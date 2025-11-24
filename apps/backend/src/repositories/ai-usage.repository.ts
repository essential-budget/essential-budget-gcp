/**
 * AI Usage Repository
 *
 * Tracks AI token usage, costs, and enforces monthly limits for premium users.
 */

import { sql } from '../db/config';
import type {
  AIUsageRow,
  AIUsageStatsRow,
  AIUsageMonthlyRow,
  AIUsageByEndpointRow,
  AIUsageByModelRow
} from './ai-usage.types';

export interface AIUsageEntry {
  id?: string;
  userId: string;
  endpoint: string;
  model: string;
  reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high';
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  responseTimeMs: number;
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  // Context caching fields
  cacheHit?: boolean;
  cachedTokens?: number;
  cacheName?: string;
  cacheKey?: string;
  // Request tracking
  requestId?: string; // Internal request ID for this AI call
  correlationId?: string; // Correlation ID from X-Correlation-ID HTTP header
  error?: string;
  metadata?: Record<string, unknown>;
  createdAt?: Date;
}

export interface UserMonthlyUsage {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  totalRequests: number;
  totalCostCents: number;
  promptCostCents: number;
  completionCostCents: number;
  lastRequestAt?: Date;
}

export class AIUsageRepository {
  /**
   * Record AI usage for a user
   */
  async recordUsage(usage: AIUsageEntry): Promise<void> {
    try {
      await sql`
        INSERT INTO ai_usage (
          user_id,
          endpoint,
          model,
          reasoning_level,
          prompt_tokens,
          completion_tokens,
          total_tokens,
          response_time_ms,
          prompt_cost_cents,
          completion_cost_cents,
          total_cost_cents,
          cache_hit,
          cached_tokens,
          cache_name,
          cache_key,
          request_id,
          correlation_id,
          error,
          metadata
        ) VALUES (
          ${usage.userId}::UUID,
          ${usage.endpoint},
          ${usage.model},
          ${usage.reasoningLevel || null},
          ${usage.promptTokens},
          ${usage.completionTokens},
          ${usage.totalTokens},
          ${usage.responseTimeMs},
          ${usage.promptCostCents},
          ${usage.completionCostCents},
          ${usage.totalCostCents},
          ${usage.cacheHit || false},
          ${usage.cachedTokens || 0},
          ${usage.cacheName || null},
          ${usage.cacheKey || null},
          ${usage.requestId || null},
          ${usage.correlationId || null},
          ${usage.error || null},
          ${usage.metadata ? JSON.stringify(usage.metadata) : null}::JSONB
        )
      `;

      const formatCost = (cents: number) => `$${(cents / 100).toFixed(4)}`;
      const cacheInfo = usage.cacheHit ? ` - Cache HIT: ${usage.cachedTokens} tokens cached` : '';
      console.log(`[AI Usage] [${usage.correlationId || 'unknown'}] Recorded: user=${usage.userId}, endpoint=${usage.endpoint}, model=${usage.model}, requestId=${usage.requestId || 'none'} - Input: ${usage.promptTokens} tokens (${formatCost(usage.promptCostCents)}), Output: ${usage.completionTokens} tokens (${formatCost(usage.completionCostCents)}), Total: ${usage.totalTokens} tokens (${formatCost(usage.totalCostCents)})${cacheInfo}`);
    } catch (error) {
      console.error('[AI Usage] Failed to record usage:', error);
      // Don't throw - we don't want to break the AI request if logging fails
    }
  }

  /**
   * Get current month's usage for a user
   */
  async getUserMonthlyUsage(userId: string): Promise<UserMonthlyUsage> {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const result = await sql<AIUsageMonthlyRow[]>`
      SELECT
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS completion_tokens,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents,
        COALESCE(SUM(prompt_cost_cents), 0)::TEXT AS prompt_cost_cents,
        COALESCE(SUM(completion_cost_cents), 0)::TEXT AS completion_cost_cents,
        MAX(created_at) AS last_request_at
      FROM ai_usage
      WHERE user_id = ${userId}::UUID
        AND created_at >= ${startOfMonth}
    `;

    const row = result[0];
    return {
      totalTokens: parseInt(row?.total_tokens || '0'),
      promptTokens: parseInt(row?.prompt_tokens || '0'),
      completionTokens: parseInt(row?.completion_tokens || '0'),
      totalRequests: parseInt(row?.total_requests || '0'),
      totalCostCents: parseInt(row?.total_cost_cents || '0'),
      promptCostCents: parseInt(row?.prompt_cost_cents || '0'),
      completionCostCents: parseInt(row?.completion_cost_cents || '0'),
      lastRequestAt: row?.last_request_at || undefined,
    };
  }

  /**
   * Get usage history for a user
   */
  async getUserUsageHistory(
    userId: string,
    limit: number = 100,
    offset: number = 0
  ): Promise<AIUsageEntry[]> {
    const result = await sql<AIUsageRow[]>`
      SELECT
        id,
        user_id,
        endpoint,
        model,
        reasoning_level,
        prompt_tokens,
        completion_tokens,
        total_tokens,
        response_time_ms,
        prompt_cost_cents,
        completion_cost_cents,
        total_cost_cents,
        request_id,
        error,
        metadata,
        created_at
      FROM ai_usage
      WHERE user_id = ${userId}::UUID
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return result.map(row => ({
      id: row.id,
      userId: row.user_id,
      endpoint: row.endpoint,
      model: row.model,
      reasoningLevel: row.reasoning_level as 'minimal' | 'low' | 'medium' | 'high' | undefined,
      promptTokens: row.prompt_tokens,
      completionTokens: row.completion_tokens,
      totalTokens: row.total_tokens,
      responseTimeMs: row.response_time_ms,
      promptCostCents: row.prompt_cost_cents,
      completionCostCents: row.completion_cost_cents,
      totalCostCents: row.total_cost_cents,
      requestId: row.request_id || undefined,
      error: row.error || undefined,
      metadata: row.metadata as Record<string, unknown> | undefined,
      createdAt: row.created_at,
    }));
  }

  /**
   * Get aggregated usage statistics for a user
   */
  async getUserUsageStats(
    userId: string,
    startDate?: Date,
    endDate?: Date
  ): Promise<{
    totalRequests: number;
    totalTokens: number;
    totalCostCents: number;
    byEndpoint: Record<string, { requests: number; tokens: number; costCents: number }>;
    byModel: Record<string, { requests: number; tokens: number; costCents: number }>;
  }> {
    // Get overall stats - use proper parameterized queries
    let overall: AIUsageStatsRow[];
    if (startDate && endDate) {
      overall = await sql<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
          AND created_at <= ${endDate}
      `;
    } else if (startDate) {
      overall = await sql<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
      `;
    } else if (endDate) {
      overall = await sql<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at <= ${endDate}
      `;
    } else {
      overall = await sql<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
      `;
    }

    // Get stats by endpoint - use proper parameterized queries
    let byEndpoint: AIUsageByEndpointRow[];
    if (startDate && endDate) {
      byEndpoint = await sql<AIUsageByEndpointRow[]>`
        SELECT
          endpoint,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
          AND created_at <= ${endDate}
        GROUP BY endpoint
      `;
    } else if (startDate) {
      byEndpoint = await sql<AIUsageByEndpointRow[]>`
        SELECT
          endpoint,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
        GROUP BY endpoint
      `;
    } else if (endDate) {
      byEndpoint = await sql<AIUsageByEndpointRow[]>`
        SELECT
          endpoint,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at <= ${endDate}
        GROUP BY endpoint
      `;
    } else {
      byEndpoint = await sql<AIUsageByEndpointRow[]>`
        SELECT
          endpoint,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
        GROUP BY endpoint
      `;
    }

    // Get stats by model - use proper parameterized queries
    let byModel: AIUsageByModelRow[];
    if (startDate && endDate) {
      byModel = await sql<AIUsageByModelRow[]>`
        SELECT
          model,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
          AND created_at <= ${endDate}
        GROUP BY model
      `;
    } else if (startDate) {
      byModel = await sql<AIUsageByModelRow[]>`
        SELECT
          model,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
        GROUP BY model
      `;
    } else if (endDate) {
      byModel = await sql<AIUsageByModelRow[]>`
        SELECT
          model,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at <= ${endDate}
        GROUP BY model
      `;
    } else {
      byModel = await sql<AIUsageByModelRow[]>`
        SELECT
          model,
          COUNT(*)::TEXT AS requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
        GROUP BY model
      `;
    }

    const overallRow = overall[0];
    return {
      totalRequests: parseInt(overallRow?.total_requests || '0'),
      totalTokens: parseInt(overallRow?.total_tokens || '0'),
      totalCostCents: parseInt(overallRow?.total_cost_cents || '0'),
      byEndpoint: byEndpoint.reduce((acc, row) => {
        acc[row.endpoint] = {
          requests: parseInt(row.requests),
          tokens: parseInt(row.tokens),
          costCents: parseInt(row.cost_cents),
        };
        return acc;
      }, {} as Record<string, { requests: number; tokens: number; costCents: number }>),
      byModel: byModel.reduce((acc, row) => {
        acc[row.model] = {
          requests: parseInt(row.requests),
          tokens: parseInt(row.tokens),
          costCents: parseInt(row.cost_cents),
        };
        return acc;
      }, {} as Record<string, { requests: number; tokens: number; costCents: number }>),
    };
  }

  /**
   * Check if user has exceeded monthly token limit
   */
  async hasExceededMonthlyLimit(userId: string, limit: number): Promise<boolean> {
    const usage = await this.getUserMonthlyUsage(userId);
    return usage.totalTokens >= limit;
  }

  /**
   * Get remaining tokens for the month
   */
  async getRemainingTokens(userId: string, limit: number): Promise<number> {
    const usage = await this.getUserMonthlyUsage(userId);
    return Math.max(0, limit - usage.totalTokens);
  }

  /**
   * Update error field for an existing usage record
   * Used when post-processing (e.g., validation) fails after AI call succeeded
   */
  async updateUsageError(requestId: string, error: string): Promise<void> {
    try {
      await sql`
        UPDATE ai_usage
        SET error = ${error}
        WHERE request_id = ${requestId}
      `;
      console.log(`[AI Usage] Updated error for requestId=${requestId}`);
    } catch (updateError) {
      console.error('[AI Usage] Failed to update error:', updateError);
      // Don't throw - error logging is best-effort
    }
  }
}

/**
 * Factory function to create a new AIUsageRepository instance
 * PREFERRED: Use this in routes/services for proper request isolation
 */
export function createAIUsageRepository(_options?: import('./base.repository').RepositoryOptions): AIUsageRepository {
  // AIUsageRepository doesn't extend BaseRepository and doesn't need options
  return new AIUsageRepository();
}




