/**
 * AI Provider Service with Usage Tracking
 *
 * Wraps the base AI provider to add automatic usage tracking,
 * cost calculation, and monthly limit enforcement.
 */

import { aiProvider as baseAIProvider } from '../ai-providers';
import { createAIUsageRepository, type AIUsageRepository } from '../../repositories/ai-usage.repository';
import { calculateTokenCost, calculateCachedTokenCost, getMonthlyTokenLimit } from '../config/gemini-pricing.config';
import { HTTPException } from 'hono/http-exception';
import type { RepositoryOptions } from '../../repositories/base.repository';
import type { AIMessage, AIResponse, AIResponseWithCache, CacheConfig, ReasoningLevel, StreamChunk } from '../ai-providers';

export class TrackedAIProvider {
  private repository: AIUsageRepository;

  constructor(repository?: AIUsageRepository) {
    this.repository = repository || createAIUsageRepository();
  }

  /**
   * Get provider configuration for reasoning level
   */
  private getProviderForReasoningLevel(level: ReasoningLevel) {
    // Map reasoning level to model - currently all use gemini-2.5-pro
    const model = process.env[`GEMINI_MODEL_${level.toUpperCase()}`] || 'gemini-2.5-pro';
    return { provider: 'gemini' as const, model };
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
        }
      });
    }

    // Warn if close to limit (90% used)
    const percentUsed = (usage.totalTokens / limit) * 100;
    if (percentUsed >= 90) {
      console.warn(`[AI Usage] User ${userId} has used ${percentUsed.toFixed(1)}% of monthly token limit`);
    }
  }

  /**
   * Get completion with automatic usage tracking
   */
  async getCompletion(
    userId: string,
    endpoint: string,
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    temperature?: number,
    correlationId?: string
  ): Promise<AIResponse> {
    // Check token limit before making request
    await this.checkTokenLimit(userId);

    const startTime = Date.now();
    const requestId = this.generateRequestId(); // Internal request ID for this AI call

    try {
      // Get completion from base provider
      const response = await baseAIProvider.getCompletion(messages, level, temperature);
      const responseTime = Date.now() - startTime;

      // Calculate costs
      const costs = calculateTokenCost(
        response.model,
        response.tokens.prompt,
        response.tokens.completion
      );

      // Record usage
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: response.model,
        reasoningLevel: level,
        promptTokens: response.tokens.prompt,
        completionTokens: response.tokens.completion,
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
        console.warn(`[AI Usage] User ${userId} exceeded monthly limit with this request`);
      }

      return response;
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
   * Get completion with context caching and automatic usage tracking
   *
   * Caches static system prompts to reduce costs by 75% for cached tokens.
   * Automatically tracks both cached and non-cached token usage.
   *
   * @param userId - User ID for usage tracking and limit enforcement
   * @param endpoint - Endpoint identifier for usage tracking
   * @param messages - User messages (system prompt in cacheConfig)
   * @param cacheConfig - Configuration for caching the system prompt
   * @param level - Reasoning level (use 'low' for Flash model which supports caching)
   * @param temperature - Optional temperature override
   * @param correlationId - Optional correlation ID from HTTP header
   * @returns AIResponseWithCache including cache hit information
   */
  async getCompletionWithCache(
    userId: string,
    endpoint: string,
    messages: AIMessage[],
    cacheConfig: CacheConfig,
    level: ReasoningLevel = 'low',
    temperature?: number,
    correlationId?: string
  ): Promise<AIResponseWithCache> {
    // Check token limit before making request
    await this.checkTokenLimit(userId);

    const startTime = Date.now();
    const requestId = this.generateRequestId();

    try {
      // Get completion with caching from base provider
      const response = await baseAIProvider.getCompletionWithCache(
        messages,
        cacheConfig,
        level,
        temperature
      );
      const responseTime = Date.now() - startTime;

      // Calculate costs with cache discount
      const costs = calculateCachedTokenCost(
        response.model,
        response.tokens.prompt,
        response.tokens.completion,
        response.cacheInfo?.cachedTokens || 0
      );

      // Record usage with cache metadata
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: response.model,
        reasoningLevel: level,
        promptTokens: response.tokens.prompt,
        completionTokens: response.tokens.completion,
        totalTokens: response.tokens.total,
        responseTimeMs: responseTime,
        promptCostCents: costs.promptCostCents,
        completionCostCents: costs.completionCostCents,
        totalCostCents: costs.totalCostCents,
        // Cache fields
        cacheHit: response.cacheInfo?.cacheHit || false,
        cachedTokens: response.cacheInfo?.cachedTokens || 0,
        cacheName: response.cacheInfo?.cacheName,
        cacheKey: cacheConfig.cacheKey,
        // Request tracking
        requestId,
        correlationId,
        metadata: {
          temperature: response.temperature,
        },
      });

      // Check if this request pushed user over limit
      const postUsage = await this.repository.getUserMonthlyUsage(userId);
      const limit = getMonthlyTokenLimit();
      if (postUsage.totalTokens >= limit) {
        console.warn(`[AI Usage] User ${userId} exceeded monthly limit with this cached request`);
      }

      // Log cache effectiveness
      if (response.cacheInfo?.cacheHit) {
        console.log(`[AI Usage] Cache hit! Saved ${response.cacheInfo.cachedTokens} tokens (75% discount)`);
      }

      return response;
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
        // Cache fields (failed request)
        cacheHit: false,
        cachedTokens: 0,
        cacheKey: cacheConfig.cacheKey,
        // Request tracking
        requestId,
        correlationId,
        error: error instanceof Error ? error.message : 'Unknown error',
        metadata: {
          cacheAttempted: true,
        },
      });

      throw error;
    }
  }

  /**
   * Stream completion with automatic usage tracking
   */
  async *streamCompletion(
    userId: string,
    endpoint: string,
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    temperature?: number,
    correlationId?: string
  ): AsyncGenerator<StreamChunk> {
    // Check token limit before making request
    await this.checkTokenLimit(userId);

    const startTime = Date.now();
    const requestId = this.generateRequestId(); // Internal request ID for this AI call
    let totalTokens = { prompt: 0, completion: 0, total: 0 };
    let model = '';

    try {
      // Stream from base provider
      for await (const chunk of baseAIProvider.streamCompletion(messages, level, temperature)) {
        // Track tokens from final chunk
        if (chunk.tokens) {
          totalTokens = chunk.tokens;
        }

        // Model will be set from the reasoning level since StreamChunk doesn't include it
        if (!model) {
          const { model: selectedModel } = this.getProviderForReasoningLevel(level);
          model = selectedModel;
        }

        yield chunk;

        // Record usage when stream is done
        if (chunk.done && totalTokens.total > 0) {
          const responseTime = Date.now() - startTime;
          const costs = calculateTokenCost(model || 'gemini-1.5-flash', totalTokens.prompt, totalTokens.completion);

          await this.repository.recordUsage({
            userId,
            endpoint,
            model: model || 'gemini-1.5-flash',
            reasoningLevel: level,
            promptTokens: totalTokens.prompt,
            completionTokens: totalTokens.completion,
            totalTokens: totalTokens.total,
            responseTimeMs: responseTime,
            promptCostCents: costs.promptCostCents,
            completionCostCents: costs.completionCostCents,
            totalCostCents: costs.totalCostCents,
            requestId, // Internal request ID
            correlationId, // Correlation ID from HTTP header
            metadata: {
              temperature,
              streamed: true,
            },
          });
        }
      }
    } catch (error) {
      const responseTime = Date.now() - startTime;

      // Record failed request
      await this.repository.recordUsage({
        userId,
        endpoint,
        model: model || 'unknown',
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
        metadata: {
          streamed: true,
        },
      });

      throw error;
    }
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
    const percentUsed = (usage.totalTokens / limit) * 100;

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
   * Generate unique request ID for tracking
   */
  private generateRequestId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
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
export function createTrackedAIProvider(options?: RepositoryOptions): TrackedAIProvider {
  const repository = createAIUsageRepository(options);
  return new TrackedAIProvider(repository);
}