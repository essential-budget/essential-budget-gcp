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
  calculateTokenCost,
  getMonthlyTokenLimit,
} from '../config/ai-pricing.config';
import { redisService } from '../../services/redis';
import { createAiQuotaChangeEvent } from '../../types/events';
import { HTTPException } from 'hono/http-exception';
import type { RepositoryOptions } from '../../repositories/base.repository';
import type {
  AIMessage,
  AIProvider,
  AIResponse,
  ReasoningLevel,
} from '../ai-providers';

export class TrackedAIProvider {
  private repository: AIUsageRepository;
  private provider: AIProvider;

  constructor(repository?: AIUsageRepository, provider?: AIProvider) {
    this.repository = repository || createAIUsageRepository();
    this.provider = provider || defaultBaseAIProvider;
  }

  /**
   * Check if user has exceeded monthly token limit
   */
  private async checkTokenLimit(userId: string): Promise<void> {
    const limit = getMonthlyTokenLimit();
    const usage = await this.repository.getUserMonthlyUsage(userId);

    if (usage.totalTokens >= limit) {
      const remainingDays = this.getDaysUntilMonthEnd();
      throw new HTTPException(429, {
        message: `Monthly AI token limit exceeded (${limit.toLocaleString()} tokens). Resets in ${remainingDays} days.`,
        cause: {
          limit,
          used: usage.totalTokens,
          remaining: 0,
          resetDate: this.getMonthEndDate().toISOString(),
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
  ): Promise<AIResponse & { requestId: string }> {
    // Check token limit before making request
    await this.checkTokenLimit(userId);

    const startTime = Date.now();
    const requestId = this.generateRequestId(); // Internal request ID for this AI call

    try {
      // Get completion from base provider
      const response = await this.provider.getCompletion(messages, level, {
        temperature,
        responseSchema,
      });
      const responseTime = Date.now() - startTime;

      // Calculate costs. Thinking tokens are billed at the same rate as
      // visible output, so we fold them into the completion-cost calculation.
      // The thinking_tokens column is recorded separately for analytics
      // (see migration 064).
      const billedOutputTokens =
        response.tokens.completion + response.tokens.thinking;
      const costs = calculateTokenCost(
        response.model,
        response.tokens.prompt,
        billedOutputTokens,
      );

      // Record usage
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: response.model,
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

      // Check if this request pushed user over limit
      const postUsage = await this.repository.getUserMonthlyUsage(userId);
      const limit = getMonthlyTokenLimit();
      if (postUsage.totalTokens >= limit) {
        console.warn(
          `[AI Usage] User ${userId} exceeded monthly limit with this request`,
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
   * Get user's current month usage
   */
  async getUserUsage(userId: string): Promise<{
    used: number;
    usedPrompt: number;
    usedCompletion: number;
    limit: number;
    remaining: number;
    percentUsed: number;
    costUSD: number;
    costPromptUSD: number;
    costCompletionUSD: number;
    resetDate: string;
    requests: number;
  }> {
    const limit = getMonthlyTokenLimit();
    const usage = await this.repository.getUserMonthlyUsage(userId);
    const remaining = Math.max(0, limit - usage.totalTokens);
    const percentUsed = Math.ceil((usage.totalTokens / limit) * 100);

    return {
      used: usage.totalTokens,
      usedPrompt: usage.promptTokens,
      usedCompletion: usage.completionTokens,
      limit,
      remaining,
      percentUsed,
      costUSD: usage.totalCostCents / 100,
      costPromptUSD: usage.promptCostCents / 100,
      costCompletionUSD: usage.completionCostCents / 100,
      resetDate: this.getMonthEndDate().toISOString(),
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

  /**
   * Get days until month end
   */
  private getDaysUntilMonthEnd(): number {
    const now = new Date();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const msUntilEnd = endOfMonth.getTime() - now.getTime();
    return Math.ceil(msUntilEnd / (1000 * 60 * 60 * 24));
  }

  /**
   * Get month end date
   */
  private getMonthEndDate(): Date {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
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
