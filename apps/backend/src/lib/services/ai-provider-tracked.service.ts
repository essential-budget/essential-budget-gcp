/**
 * AI Provider Service with Usage Tracking
 *
 * Wraps the base AI provider to add automatic usage tracking,
 * cost calculation, and monthly limit enforcement.
 */

import { aiProvider as defaultBaseAIProvider } from '../ai-providers';
import {
  createAIUsageRepository,
  type AIUsageRepository,
} from '../../repositories/ai-usage.repository';
import {
  calculateKnownModelTokenCost,
  calculateTokenCost,
  getMonthlyTokenLimit,
  MONTHLY_AI_BUDGET_CENTS,
} from '../config/ai-pricing.config';
import { resolveTrackedAIEndpointModel } from '../config/ai-model-policy.config';
import {
  AI_CREDITS_MONTHLY,
  aiCreditsFromCents,
  type AiCreditsView,
} from '@my-eb-app/shared';
import { redisService } from '../../services/redis';
import { createAiQuotaChangeEvent } from '../../types/events';
import { HTTPException } from 'hono/http-exception';
import type { RepositoryOptions } from '../../repositories/base.repository';
import type {
  AIMessage,
  AIProvider,
  AIResponse,
  CompletionConfig,
  ReasoningLevel,
} from '../ai-providers';

/** Subscription lookup seam (injectable for tests). */
export type IsPremiumLookup = (pgUserId: string) => Promise<boolean>;
export type AICompletionExecutionOptions = Pick<
  CompletionConfig,
  | 'maxOutputTokens'
  | 'requestTimeoutMs'
  | 'retryTransientErrors'
  | 'abortSignal'
>;

async function defaultIsPremiumLookup(pgUserId: string): Promise<boolean> {
  // Lazy import: subscription.service has a heavier dependency chain and
  // this avoids any import-cycle risk inside lib/services
  const { createSubscriptionService } = await import('./subscription.service');
  const status =
    await createSubscriptionService().getSubscriptionStatus(pgUserId);
  return status.isPremium;
}

export class TrackedAIProvider {
  private repository: AIUsageRepository;
  private provider: AIProvider;
  private isPremiumLookup: IsPremiumLookup;

  constructor(
    repository?: AIUsageRepository,
    provider?: AIProvider,
    isPremiumLookup?: IsPremiumLookup,
  ) {
    this.repository = repository || createAIUsageRepository();
    this.provider = provider || defaultBaseAIProvider;
    this.isPremiumLookup = isPremiumLookup || defaultIsPremiumLookup;
  }

  /** Resolve the caller's tier-aware monthly token limit. */
  private async resolveTokenLimit(userId: string): Promise<number> {
    return getMonthlyTokenLimit(await this.isPremiumLookup(userId));
  }

  /** Whole days from now until the window resets, for user-facing copy. */
  private daysUntilReset(resetsAt: Date): number {
    return Math.max(
      1,
      Math.ceil((resetsAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)),
    );
  }

  /**
   * Primary AI cap: block when the user has spent their unified monthly dollar
   * budget (MONTHLY_AI_BUDGET_CENTS). General AI, receipt scanning, and recipe
   * scanning all draw from this one budget. The window resets on the user's
   * premium anniversary day (see AIUsageRepository.getAllowanceWindow). Cost
   * is known only after a call, so this admits at most one final over-budget
   * request, bounded by a single call's cost.
   */
  private async checkDollarBudget(userId: string): Promise<void> {
    const budget = await this.repository.checkMonthlyBudget(
      userId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    if (!budget.allowed) {
      const remainingDays = this.daysUntilReset(budget.resetsAt);
      // User-facing copy speaks credits only (v2 pricing D7): never dollars.
      throw new HTTPException(429, {
        message: `You've used all ${AI_CREDITS_MONTHLY} of your monthly AI credits. Resets in ${remainingDays} days.`,
        cause: {
          limitCents: budget.limitCents,
          usedCents: budget.usedCents,
          remainingCents: budget.remainingCents,
          resetDate: budget.resetsAt.toISOString(),
        },
      });
    }
  }

  /**
   * Secondary backstop: the per-tier monthly token limit, which guards against
   * pathological single-request token bursts. All metered endpoints (including
   * receipt scans) count here over the same anniversary window as the dollar
   * budget; the unified dollar budget is the primary cap. Returns the resolved
   * limit so callers can reuse it without a second subscription lookup.
   */
  private async checkTokenLimit(userId: string): Promise<number> {
    const limit = await this.resolveTokenLimit(userId);

    const window = await this.repository.getAllowanceWindow(userId);
    const usage = await this.repository.getUserMonthlyUsage(
      userId,
      window.start,
    );

    if (usage.totalTokens >= limit) {
      const remainingDays = this.daysUntilReset(window.resetsAt);
      // Internal backstop, but the message can reach users: keep it free of
      // token counts and dollars (D7 - allowances are presented as credits;
      // this backstop is not the credit allowance, so it names neither).
      throw new HTTPException(429, {
        message: `Monthly AI usage limit reached. Resets in ${remainingDays} days.`,
        cause: {
          limit,
          used: usage.totalTokens,
          remaining: 0,
          resetDate: window.resetsAt.toISOString(),
        },
      });
    }

    // Warn if close to limit (90% used)
    const percentUsed = (usage.totalTokens / limit) * 100;
    if (percentUsed >= 90) {
      console.warn(
        `[AI Usage] User ${userId} has used ${percentUsed.toFixed(1)}% of monthly token limit`,
      );
    }
    return limit;
  }

  /**
   * Get completion with automatic usage tracking
   * Returns both the response and the requestId for later error tracking
   */
  async getCompletion(
    userId: string,
    endpoint: string,
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    temperature?: number,
    correlationId?: string,
    responseSchema?: Record<string, unknown>,
    quotaEvent?: { firebaseUid: string; limitCents: number },
    thinkingBudget?: number,
    execution?: AICompletionExecutionOptions,
  ): Promise<AIResponse & { requestId: string }> {
    // Primary cap: the unified monthly dollar budget (all metered AI draws it).
    await this.checkDollarBudget(userId);
    // Secondary backstop: the per-tier token limit.
    const tokenLimit = await this.checkTokenLimit(userId);

    const startTime = Date.now();
    const requestId = this.generateRequestId(); // Internal request ID for this AI call
    const routedModel = resolveTrackedAIEndpointModel(endpoint);

    try {
      // Get completion from base provider
      const response = await this.provider.getCompletion(messages, level, {
        ...(routedModel !== undefined && { model: routedModel }),
        temperature,
        responseSchema,
        thinkingBudget,
        maxOutputTokens: execution?.maxOutputTokens,
        requestTimeoutMs: execution?.requestTimeoutMs,
        retryTransientErrors: execution?.retryTransientErrors,
        abortSignal: execution?.abortSignal,
      });
      const responseTime = Date.now() - startTime;

      // Calculate costs. Thinking tokens are billed at the same rate as
      // visible output, so we fold them into the completion-cost calculation.
      // The thinking_tokens column is recorded separately for analytics
      // (see migration 064).
      const billedOutputTokens =
        response.tokens.completion + response.tokens.thinking;
      // The explicit routed model is the billing authority. Test doubles and
      // alternate providers may return their own diagnostic model label, but
      // that must not override the production model we actually requested.
      const accountingModel = routedModel ?? response.model;
      const costs = routedModel
        ? calculateKnownModelTokenCost(
            accountingModel,
            response.tokens.prompt,
            billedOutputTokens,
          )
        : calculateTokenCost(
            response.model,
            response.tokens.prompt,
            billedOutputTokens,
          );

      // Record usage
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: accountingModel,
        reasoningLevel: level,
        promptTokens: response.tokens.prompt,
        completionTokens: response.tokens.completion,
        thinkingTokens: response.tokens.thinking,
        totalTokens: response.tokens.total,
        responseTimeMs: responseTime,
        promptCostCents: costs.promptCostCents,
        completionCostCents: costs.completionCostCents,
        totalCostCents: costs.totalCostCents,
        requestId, // Internal request ID
        correlationId, // Correlation ID from HTTP header
        metadata: {
          temperature: response.temperature,
        },
      });

      // Warn if this request pushed the user over their token backstop.
      const postUsage = await this.repository.getUserMonthlyUsage(userId);
      if (postUsage.totalTokens >= tokenLimit) {
        console.warn(
          `[AI Usage] User ${userId} exceeded monthly token backstop with this request`,
        );
      }

      // Publish SSE quota event for real-time UI updates
      if (quotaEvent) {
        await this.publishQuotaEvent(
          userId,
          quotaEvent.firebaseUid,
          quotaEvent.limitCents,
          correlationId,
        );
      }

      return { ...response, requestId };
    } catch (error) {
      const responseTime = Date.now() - startTime;

      // Record failed request
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: 'unknown',
        reasoningLevel: level,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        responseTimeMs: responseTime,
        promptCostCents: 0,
        completionCostCents: 0,
        totalCostCents: 0,
        requestId, // Internal request ID
        correlationId, // Correlation ID from HTTP header
        error: error instanceof Error ? error.message : 'Unknown error',
      });

      throw error;
    }
  }

  /**
   * Update error field for a completed request
   * Used when post-processing (e.g., validation) fails after AI call succeeded
   */
  async updateUsageError(requestId: string, error: string): Promise<void> {
    await this.repository.updateUsageError(requestId, error);
  }

  /**
   * Get user's current allowance-window usage.
   *
   * Two meters in one payload, deliberately distinct (D7):
   * - `credits` is the USER-FACING allowance view (the unified monthly AI
   *   budget mapped to whole credits, 1 credit = 1 cent internally). This is
   *   the only part a client should present.
   * - the token fields describe the internal per-tier token BACKSTOP, and the
   *   `*CostCents` fields are raw internal cent accounting (fractional cents
   *   possible) - diagnostics, never for display, and never dollars.
   */
  async getUserUsage(userId: string): Promise<{
    used: number;
    usedPrompt: number;
    usedCompletion: number;
    limit: number;
    remaining: number;
    percentUsed: number;
    costCents: number;
    promptCostCents: number;
    completionCostCents: number;
    credits: AiCreditsView;
    purchasedBalanceCents: number;
    purchasedDrawnWindowCents: number;
    resetDate: string;
    requests: number;
  }> {
    const limit = await this.resolveTokenLimit(userId);
    const window = await this.repository.getAllowanceWindow(userId);
    const [usage, budget] = await Promise.all([
      this.repository.getUserMonthlyUsage(userId, window.start),
      // The allowance view: monthly-attributed premium spend plus the
      // purchased rollover balance (D8) - the same numbers the meter shows.
      this.repository.checkMonthlyBudget(userId, MONTHLY_AI_BUDGET_CENTS),
    ]);
    const remaining = Math.max(0, limit - usage.totalTokens);
    const percentUsed = Math.ceil((usage.totalTokens / limit) * 100);

    return {
      used: usage.totalTokens,
      usedPrompt: usage.promptTokens,
      usedCompletion: usage.completionTokens,
      limit,
      remaining,
      percentUsed,
      costCents: usage.totalCostCents,
      promptCostCents: usage.promptCostCents,
      completionCostCents: usage.completionCostCents,
      credits: aiCreditsFromCents(budget.usedCents, budget.limitCents),
      purchasedBalanceCents: budget.purchasedBalanceCents,
      purchasedDrawnWindowCents: budget.purchasedDrawnWindowCents,
      resetDate: window.resetsAt.toISOString(),
      requests: usage.totalRequests,
    };
  }

  /**
   * Publish ai-quota SSE event for real-time UI updates (best-effort)
   */
  private async publishQuotaEvent(
    userId: string,
    firebaseUid: string,
    limitCents: number,
    correlationId?: string,
  ): Promise<void> {
    try {
      // The AI budget meter reflects ALL metered AI spend, including receipt
      // and recipe scans, since they now draw the same unified dollar budget.
      const budget = await this.repository.checkMonthlyBudget(
        userId,
        limitCents,
      );
      const percentUsed = Math.ceil(
        (budget.usedCents / budget.limitCents) * 100,
      );

      const event = createAiQuotaChangeEvent(
        firebaseUid,
        {
          percentUsed,
          usedCents: budget.usedCents,
          limitCents: budget.limitCents,
          remainingCents: budget.remainingCents,
        },
        correlationId,
      );

      await redisService.publish('data-changes', event);
      console.log(
        `[AI Usage] Published ai-quota SSE event for firebaseUid=${firebaseUid}, percentUsed=${percentUsed}%`,
      );
    } catch (error) {
      console.error('[AI Usage] Failed to publish quota SSE event:', error);
    }
  }

  /**
   * Generate unique request ID for tracking
   */
  private generateRequestId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }
}

/**
 * Factory function to create TrackedAIProvider with proper repository context
 */
export function createTrackedAIProvider(
  options?: RepositoryOptions,
): TrackedAIProvider {
  const repository = createAIUsageRepository(options);
  return new TrackedAIProvider(repository);
}
