/**
 * AI Usage Repository
 *
 * Tracks AI token usage, costs, and enforces monthly limits for premium users.
 *
 * SECURITY MODEL:
 * All queries filter by user_id parameter from authenticated route context.
 * This is a read-heavy analytics repository - most SELECTs are aggregations.
 * The TOCTOU warnings are false positives: analytics SELECTs are unrelated to UPDATEs.
 *
 * toctou-ignore: Analytics queries are independent read operations, not authorization checks
 * row-security-ignore: All queries filter by user_id from authenticated context
 */

import { sql } from '../db/config';
import { redisService } from '../services/redis';
import { createAiQuotaChangeEvent } from '../types/events';
import { createAiCreditRepository } from './ai-credit.repository';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import {
  anniversaryWindowStart,
  anniversaryWindowEnd,
  monthStartUTC,
  resolveAllowanceAnchor,
} from '../utils/anniversary-window';
import {
  AI_USAGE_TYPE,
  AI_BILLING_SOURCE,
  AI_REASONING_LEVEL,
  AI_REASONING_LEVEL_BY_ID,
  type AIReasoningLevelLabel,
} from '@my-eb-app/shared';
import type {
  AIUsageRow,
  AIUsageStatsRow,
  AIUsageMonthlyRow,
  AIUsageByEndpointRow,
  AIUsageByModelRow,
} from './ai-usage.types';

export type UsageType = 'text' | 'image' | 'vision';
export type BillingSource = 'premium' | 'credits' | 'free';

export interface AIUsageEntry {
  id?: string;
  userId: string;
  endpoint: string;
  model: string;
  usageType?: UsageType;
  reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high';
  promptTokens: number;
  completionTokens: number;
  /**
   * Internal reasoning tokens consumed by thinking-capable models. Billed at
   * the output rate (cost is included in `completionCostCents`). 0 when the
   * model isn't a thinking model or didn't produce thoughts for this request.
   */
  thinkingTokens?: number;
  totalTokens: number;
  responseTimeMs: number;
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  // Image generation fields
  imageCount?: number;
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
  // Billing source: 'premium' (monthly budget), 'credits' (icon credits), 'free' (platform cost)
  billingSource?: BillingSource;
}

export interface ImageUsageEntry {
  userId: string;
  endpoint: string;
  model: string;
  imageCount: number;
  costCents: number;
  responseTimeMs: number;
  correlationId?: string;
  error?: string;
  metadata?: Record<string, unknown>;
  billingSource?: BillingSource;
}

export interface UserMonthlyUsage {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  totalRequests: number;
  totalCostCents: number;
  promptCostCents: number;
  completionCostCents: number;
  textCostCents: number;
  imageCostCents: number;
  imageCount: number;
  lastRequestAt?: Date;
}

export interface MonthlyBudgetCheck {
  allowed: boolean;
  /**
   * Window spend attributed to the MONTHLY allowance only (v2 pricing D8):
   * premium AI spend minus this window's purchased-credit draws. Never
   * counts spend that purchased credits already covered.
   */
  usedCents: number;
  /** The monthly allowance in cents (unchanged by purchased credits). */
  limitCents: number;
  /**
   * TOTAL spendable cents right now: monthly headroom PLUS the purchased
   * balance. Gates compare per-call estimates against this.
   */
  remainingCents: number;
  textCostCents: number;
  imageCostCents: number;
  requestCount: number;
  imageCount: number;
  /** Purchased AI-credit balance in cents, floored at 0 (D8 rollover). */
  purchasedBalanceCents: number;
  /** Purchased cents drawn this window (the meter's extra-segment fill). */
  purchasedDrawnWindowCents: number;
  /** First instant of the current allowance window (see getAllowanceWindow). */
  windowStart: Date;
  /** The moment the allowance resets: the next monthly anniversary. */
  resetsAt: Date;
}

/** A user's current monthly allowance window (see getAllowanceWindow). */
export interface AllowanceWindow {
  /** The anchor date whose day-of-month the window turns on, or null when the
   * user has neither a premium activation nor a readable signup date. */
  anchor: Date | null;
  start: Date;
  resetsAt: Date;
}

export class AIUsageRepository {
  /**
   * Query client seam: the global pool by default, injectable for unit tests
   * and transactions (the table-function-queries pattern - a process-global
   * mock of db/config would poison every other suite in the shared test
   * process).
   */
  private readonly sqlClient: typeof sql;

  constructor(sqlClient: typeof sql = sql) {
    this.sqlClient = sqlClient;
  }

  /**
   * After premium-billed spend is recorded, draw any over-allowance overflow
   * from the user's purchased AI-credit balance (v2 pricing D8: monthly
   * credits spend first, purchased credits cover the rest). The SQL function
   * is advisory-locked, catch-up (a previously missed draw is folded into
   * the next call's overflow within the window) and balance-capped, so this
   * single choke point behind every premium usage insert keeps the ledger
   * consistent without any caller changes. Best-effort like the usage insert
   * itself: a failure is logged, never thrown, and self-heals on the next
   * premium call in the window.
   */
  private async drawPurchasedOverflow(
    userId: string,
    billingSource: BillingSource | undefined,
    costCents: number,
  ): Promise<void> {
    if ((billingSource ?? 'premium') !== 'premium' || costCents <= 0) return;
    try {
      const window = await this.getAllowanceWindow(userId);
      await createAiCreditRepository({
        sqlClient: this.sqlClient,
      }).drawPurchasedCredits(userId, MONTHLY_AI_BUDGET_CENTS, window.start);
    } catch (error) {
      console.error(
        '[AI Usage] Failed to draw purchased AI credits (will catch up on the next premium call):',
        error,
      );
    }
  }

  /**
   * Record AI text generation usage for a user
   */
  async recordUsage(usage: AIUsageEntry): Promise<void> {
    try {
      await this.sqlClient`
        INSERT INTO ai_usage (
          user_id,
          endpoint,
          model,
          usage_type,
          reasoning_level,
          prompt_tokens,
          completion_tokens,
          thinking_tokens,
          total_tokens,
          response_time_ms,
          prompt_cost_cents,
          completion_cost_cents,
          total_cost_cents,
          image_count,
          cache_hit,
          cached_tokens,
          cache_name,
          cache_key,
          request_id,
          correlation_id,
          error,
          metadata,
          billing_source
        ) VALUES (
          ${usage.userId}::UUID,
          ${usage.endpoint},
          ${usage.model},
          ${AI_USAGE_TYPE[usage.usageType || 'text']}::SMALLINT,
          ${usage.reasoningLevel ? AI_REASONING_LEVEL[usage.reasoningLevel] : null}::SMALLINT,
          ${usage.promptTokens},
          ${usage.completionTokens},
          ${usage.thinkingTokens || 0},
          ${usage.totalTokens},
          ${usage.responseTimeMs},
          ${usage.promptCostCents},
          ${usage.completionCostCents},
          ${usage.totalCostCents},
          ${usage.imageCount || 0},
          ${usage.cacheHit || false},
          ${usage.cachedTokens || 0},
          ${usage.cacheName || null},
          ${usage.cacheKey || null},
          ${usage.requestId || null},
          ${usage.correlationId || null},
          ${usage.error || null},
          ${usage.metadata ? JSON.stringify(usage.metadata) : null}::JSONB,
          ${AI_BILLING_SOURCE[usage.billingSource ?? 'premium']}::SMALLINT
        )
      `;

      const formatCost = (cents: number) => `$${(cents / 100).toFixed(4)}`;
      const cacheInfo = usage.cacheHit
        ? ` - Cache HIT: ${usage.cachedTokens} tokens cached`
        : '';
      const thinkingInfo =
        (usage.thinkingTokens || 0) > 0
          ? `, Thinking: ${usage.thinkingTokens} tokens (billed in Output)`
          : '';
      console.log(
        `[AI Usage] [${usage.correlationId || 'unknown'}] Recorded: user=${usage.userId}, endpoint=${usage.endpoint}, model=${usage.model}, requestId=${usage.requestId || 'none'} - Input: ${usage.promptTokens} tokens (${formatCost(usage.promptCostCents)}), Output: ${usage.completionTokens} tokens (${formatCost(usage.completionCostCents)})${thinkingInfo}, Total: ${usage.totalTokens} tokens (${formatCost(usage.totalCostCents)})${cacheInfo}`,
      );

      // Purchased-credit draw order (D8): settle any over-allowance overflow
      // against the rollover balance right behind the spend it covers.
      await this.drawPurchasedOverflow(
        usage.userId,
        usage.billingSource,
        usage.totalCostCents,
      );
    } catch (error) {
      console.error('[AI Usage] Failed to record usage:', error);
      // Don't throw - we don't want to break the AI request if logging fails
    }
  }

  /**
   * Record AI image generation usage for a user
   */
  async recordImageUsage(usage: ImageUsageEntry): Promise<void> {
    try {
      await this.sqlClient`
        INSERT INTO ai_usage (
          user_id,
          endpoint,
          model,
          usage_type,
          prompt_tokens,
          completion_tokens,
          total_tokens,
          response_time_ms,
          prompt_cost_cents,
          completion_cost_cents,
          total_cost_cents,
          image_count,
          correlation_id,
          error,
          metadata,
          billing_source
        ) VALUES (
          ${usage.userId}::UUID,
          ${usage.endpoint},
          ${usage.model},
          ${AI_USAGE_TYPE.image}::SMALLINT,
          0,
          0,
          0,
          ${usage.responseTimeMs},
          0,
          0,
          ${usage.costCents},
          ${usage.imageCount},
          ${usage.correlationId || null},
          ${usage.error || null},
          ${usage.metadata ? JSON.stringify(usage.metadata) : null}::JSONB,
          ${AI_BILLING_SOURCE[usage.billingSource ?? 'premium']}::SMALLINT
        )
      `;

      const formatCost = (cents: number) => `$${(cents / 100).toFixed(4)}`;
      console.log(
        `[AI Usage] [${usage.correlationId || 'unknown'}] Recorded IMAGE: user=${usage.userId}, endpoint=${usage.endpoint}, model=${usage.model} - ${usage.imageCount} image(s) (${formatCost(usage.costCents)})`,
      );

      // Purchased-credit draw order (D8), same choke point as recordUsage.
      await this.drawPurchasedOverflow(
        usage.userId,
        usage.billingSource,
        usage.costCents,
      );
    } catch (error) {
      console.error('[AI Usage] Failed to record image usage:', error);
      // Don't throw - we don't want to break the AI request if logging fails
    }
  }

  /**
   * Record AI image generation usage and broadcast SSE event with updated quota
   * This enables real-time quota sync across multiple browser sessions
   *
   * @param usage - Image usage entry (userId is PostgreSQL UUID)
   * @param limitCents - Monthly budget limit in cents
   * @param firebaseUid - Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
   */
  async recordImageUsageWithQuotaEvent(
    usage: ImageUsageEntry,
    limitCents: number,
    firebaseUid: string,
  ): Promise<void> {
    // Record the usage first
    await this.recordImageUsage(usage);

    // Fetch updated quota and broadcast SSE event (the meter reflects ALL
    // metered AI spend, including receipt and recipe scans).
    try {
      const budget = await this.checkMonthlyBudget(usage.userId, limitCents);
      const percentUsed = Math.ceil(
        (budget.usedCents / budget.limitCents) * 100,
      );

      // Use Firebase UID for event routing (SSE connections are keyed by Firebase UID)
      const event = createAiQuotaChangeEvent(
        firebaseUid,
        {
          percentUsed,
          usedCents: budget.usedCents,
          limitCents: budget.limitCents,
          remainingCents: budget.remainingCents,
        },
        usage.correlationId,
      );

      await redisService.publish('data-changes', event);
      console.log(
        `[AI Usage] Published ai-quota SSE event for firebaseUid=${firebaseUid}, percentUsed=${percentUsed}%`,
      );
    } catch (error) {
      console.error('[AI Usage] Failed to publish quota SSE event:', error);
      // Don't throw - SSE notification is best-effort
    }
  }

  /**
   * Resolve the user's current monthly allowance window.
   *
   * Owner rule (2026-07-29, defect log D-002/D-003): allowances reset on the
   * day of month Premium was first activated (the billing anniversary; the
   * earliest of the subscription row's creation and a manual premium grant),
   * falling back to the account signup day for never-premium users, then to
   * the calendar month if no date is readable at all. The AI dollar budget,
   * the token backstop, and the free receipt scan window all use this.
   */
  async getAllowanceWindow(
    userId: string,
    now: Date = new Date(),
  ): Promise<AllowanceWindow> {
    // row-security-ignore: Query filtered by authenticated user_id
    const [row] = await this.sqlClient<
      Array<{
        signup_at: Date | null;
        premium_at: Date | null;
        manual_premium_set_at: Date | null;
      }>
    >`
      SELECT u.created_at AS signup_at,
             s.created_at AS premium_at,
             u.manual_premium_set_at
      FROM users u
      LEFT JOIN subscriptions s ON s.user_id = u.id
      WHERE u.id = ${userId}::UUID
    `;

    const anchor = resolveAllowanceAnchor({
      signupAt: row?.signup_at ?? null,
      premiumAt: row?.premium_at ?? null,
      manualPremiumSetAt: row?.manual_premium_set_at ?? null,
    });

    if (!anchor) {
      return {
        anchor: null,
        start: monthStartUTC(now),
        resetsAt: new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
        ),
      };
    }
    return {
      anchor,
      start: anniversaryWindowStart(anchor, now),
      resetsAt: anniversaryWindowEnd(anchor, now),
    };
  }

  /**
   * Check if user is within their monthly AI budget. The window is the
   * user's anniversary window (getAllowanceWindow), not the calendar month.
   */
  async checkMonthlyBudget(
    userId: string,
    limitCents: number,
  ): Promise<MonthlyBudgetCheck> {
    const window = await this.getAllowanceWindow(userId).catch((error) => {
      console.error('[AI Usage] Failed to resolve allowance window:', error);
      const now = new Date();
      return {
        anchor: null,
        start: monthStartUTC(now),
        resetsAt: new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
        ),
      } satisfies AllowanceWindow;
    });
    try {
      const result = await this.sqlClient<
        Array<{
          allowed: boolean;
          used_cents: string;
          limit_cents: string;
          remaining_cents: string;
          text_cost_cents: string;
          image_cost_cents: string;
          request_count: string;
          image_count: string;
          purchased_balance_cents: string;
          purchased_drawn_window_cents: string;
        }>
      >`
        SELECT * FROM fn_check_monthly_ai_budget(${userId}::UUID, ${limitCents}, ${window.start})
      `;

      if (result.length === 0) {
        return {
          allowed: true,
          usedCents: 0,
          limitCents,
          remainingCents: limitCents,
          textCostCents: 0,
          imageCostCents: 0,
          requestCount: 0,
          imageCount: 0,
          purchasedBalanceCents: 0,
          purchasedDrawnWindowCents: 0,
          windowStart: window.start,
          resetsAt: window.resetsAt,
        };
      }

      const row = result[0];
      // used_cents is the monthly-attributed spend (window premium spend
      // minus this window's purchased-credit draws, migration 126).
      const usedCents = parseFloat(row.used_cents);
      const purchasedBalanceCents = parseFloat(row.purchased_balance_cents);
      return {
        // D8 draw order: blocked only when the monthly allowance is spent
        // AND no purchased balance remains (mirrors the SQL function).
        allowed: usedCents <= limitCents || purchasedBalanceCents > 0,
        usedCents,
        limitCents,
        remainingCents:
          Math.max(0, limitCents - usedCents) + purchasedBalanceCents,
        textCostCents: parseFloat(row.text_cost_cents),
        imageCostCents: parseFloat(row.image_cost_cents),
        requestCount: parseInt(row.request_count),
        imageCount: parseInt(row.image_count),
        purchasedBalanceCents,
        purchasedDrawnWindowCents: parseFloat(row.purchased_drawn_window_cents),
        windowStart: window.start,
        resetsAt: window.resetsAt,
      };
    } catch (error) {
      console.error('[AI Usage] Failed to check monthly budget:', error);
      // On error, allow the request but log the issue
      return {
        allowed: true,
        usedCents: 0,
        limitCents,
        remainingCents: limitCents,
        textCostCents: 0,
        imageCostCents: 0,
        requestCount: 0,
        imageCount: 0,
        purchasedBalanceCents: 0,
        purchasedDrawnWindowCents: 0,
        windowStart: window.start,
        resetsAt: window.resetsAt,
      };
    }
  }

  /**
   * Get the current allowance window's usage for a user. Counts ALL metered
   * AI (general AI, receipt scans, recipe scans) - they share one unified
   * dollar budget. The window is the user's anniversary window
   * (getAllowanceWindow); pass `windowStart` to reuse one the caller already
   * resolved.
   */
  async getUserMonthlyUsage(
    userId: string,
    windowStart?: Date,
  ): Promise<UserMonthlyUsage> {
    const startOfMonth =
      windowStart ?? (await this.getAllowanceWindow(userId)).start;

    // toctou-ignore: Read-only analytics query, not an authorization check
    const result = await this.sqlClient<AIUsageMonthlyRow[]>`
      SELECT
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS completion_tokens,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents,
        COALESCE(SUM(prompt_cost_cents), 0)::TEXT AS prompt_cost_cents,
        COALESCE(SUM(completion_cost_cents), 0)::TEXT AS completion_cost_cents,
        COALESCE(SUM(total_cost_cents) FILTER (WHERE usage_type = ${AI_USAGE_TYPE.text}), 0)::TEXT AS text_cost_cents,
        COALESCE(SUM(total_cost_cents) FILTER (WHERE usage_type = ${AI_USAGE_TYPE.image}), 0)::TEXT AS image_cost_cents,
        COALESCE(SUM(image_count), 0)::TEXT AS image_count,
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
      textCostCents: parseInt(row?.text_cost_cents || '0'),
      imageCostCents: parseInt(row?.image_cost_cents || '0'),
      imageCount: parseInt(row?.image_count || '0'),
      lastRequestAt: row?.last_request_at || undefined,
    };
  }

  /**
   * Get usage history for a user
   */
  async getUserUsageHistory(
    userId: string,
    limit: number = 100,
    offset: number = 0,
  ): Promise<AIUsageEntry[]> {
    // toctou-ignore: Read-only analytics query, not an authorization check
    const result = await this.sqlClient<AIUsageRow[]>`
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

    return result.map((row) => ({
      id: row.id,
      userId: row.user_id,
      endpoint: row.endpoint,
      model: row.model,
      reasoningLevel:
        row.reasoning_level != null
          ? (AI_REASONING_LEVEL_BY_ID[
              row.reasoning_level as unknown as keyof typeof AI_REASONING_LEVEL_BY_ID
            ] as AIReasoningLevelLabel)
          : undefined,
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
    endDate?: Date,
  ): Promise<{
    totalRequests: number;
    totalTokens: number;
    totalCostCents: number;
    byEndpoint: Record<
      string,
      { requests: number; tokens: number; costCents: number }
    >;
    byModel: Record<
      string,
      { requests: number; tokens: number; costCents: number }
    >;
  }> {
    // Get overall stats - use proper parameterized queries
    let overall: AIUsageStatsRow[];
    if (startDate && endDate) {
      // toctou-ignore: Read-only analytics query, not an authorization check
      overall = await this.sqlClient<AIUsageStatsRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      overall = await this.sqlClient<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at >= ${startDate}
      `;
    } else if (endDate) {
      // toctou-ignore: Read-only analytics query, not an authorization check
      overall = await this.sqlClient<AIUsageStatsRow[]>`
        SELECT
          COUNT(*)::TEXT AS total_requests,
          COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
          COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
        FROM ai_usage
        WHERE user_id = ${userId}::UUID
          AND created_at <= ${endDate}
      `;
    } else {
      // toctou-ignore: Read-only analytics query, not an authorization check
      overall = await this.sqlClient<AIUsageStatsRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byEndpoint = await this.sqlClient<AIUsageByEndpointRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byEndpoint = await this.sqlClient<AIUsageByEndpointRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byEndpoint = await this.sqlClient<AIUsageByEndpointRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byEndpoint = await this.sqlClient<AIUsageByEndpointRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byModel = await this.sqlClient<AIUsageByModelRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byModel = await this.sqlClient<AIUsageByModelRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byModel = await this.sqlClient<AIUsageByModelRow[]>`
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
      // toctou-ignore: Read-only analytics query, not an authorization check
      byModel = await this.sqlClient<AIUsageByModelRow[]>`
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
      byEndpoint: byEndpoint.reduce(
        (acc, row) => {
          acc[row.endpoint] = {
            requests: parseInt(row.requests),
            tokens: parseInt(row.tokens),
            costCents: parseInt(row.cost_cents),
          };
          return acc;
        },
        {} as Record<
          string,
          { requests: number; tokens: number; costCents: number }
        >,
      ),
      byModel: byModel.reduce(
        (acc, row) => {
          acc[row.model] = {
            requests: parseInt(row.requests),
            tokens: parseInt(row.tokens),
            costCents: parseInt(row.cost_cents),
          };
          return acc;
        },
        {} as Record<
          string,
          { requests: number; tokens: number; costCents: number }
        >,
      ),
    };
  }

  /**
   * Check if user has exceeded monthly token limit
   */
  async hasExceededMonthlyLimit(
    userId: string,
    limit: number,
  ): Promise<boolean> {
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
      await this.sqlClient`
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

  /**
   * Count monthly requests for a specific endpoint
   * Used to enforce per-endpoint rate limits (e.g., 20 username moderations per month)
   */
  async countMonthlyRequestsByEndpoint(
    userId: string,
    endpoint: string,
  ): Promise<number> {
    const result = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*)::TEXT as count
      FROM ai_usage
      WHERE user_id = ${userId}::UUID
        AND endpoint = ${endpoint}
        AND created_at >= date_trunc('month', NOW())
    `;
    return parseInt(result[0]?.count || '0', 10);
  }
}

/**
 * Factory function to create a new AIUsageRepository instance
 * PREFERRED: Use this in routes/services for proper request isolation
 */
export function createAIUsageRepository(
  _options?: import('./base.repository').RepositoryOptions,
): AIUsageRepository {
  // AIUsageRepository doesn't extend BaseRepository and doesn't need options
  return new AIUsageRepository();
}
