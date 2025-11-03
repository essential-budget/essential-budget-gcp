/**
 * Opportunities Routes
 *
 * API endpoints for affiliate opportunity detection using Gemini AI.
 *
 * Single Responsibility: Route handlers for opportunities feature
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository } from '../repositories';
import { AffiliatesRepository } from '../repositories/affiliates.repository';
import {
  OpportunityAnalyzerService,
  type ItemEvent
} from '../services/opportunity-analyzer.service';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { sql } from '../db/config';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId?: string;
  correlationId?: string;
  startTime?: number;
}

const router = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
router.use('*', authMiddleware);

// Helper to ensure PostgreSQL user exists
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '', undefined);
}

// Interface for account analytics
interface AccountAnalytics {
  accountName: string;
  currentBalance: number;
  lowestBalance: number;
  highestBalance: number;
  avgBalance: number;
  volatilityScore: number; // 0-100, higher = more volatile
  daysAnalyzed: number;
}

interface FinancialHealthMetrics {
  accounts: AccountAnalytics[];
  overallLowestBalance: number;
  overallHighestBalance: number;
  overallAvgBalance: number;
  criticallyLowDays: number; // Days where total balance < $100
  trendDirection: 'improving' | 'declining' | 'stable';
}

/**
 * Calculate account analytics from historical data
 * Analyzes last 90 days of history to provide financial health metrics
 */
async function calculateAccountAnalytics(
  userId: string,
  itemEvents: ItemEvent[]
): Promise<FinancialHealthMetrics> {
  try {
    // Extract unique account names from current state
    const accountNames = new Set<string>();
    const currentBalances = new Map<string, number>();

    itemEvents.forEach(event => {
      if (event.account) {
        accountNames.add(event.account.nm);
        currentBalances.set(event.account.nm, event.account.bal);
      }
    });

    // If no accounts, return empty analysis
    if (accountNames.size === 0) {
      return {
        accounts: [],
        overallLowestBalance: 0,
        overallHighestBalance: 0,
        overallAvgBalance: 0,
        criticallyLowDays: 0,
        trendDirection: 'stable'
      };
    }

    // Query last 90 days of resolved history to reconstruct balance changes
    // Note: This is a simplified analysis based on current balance and history
    // For more accurate tracking, we'd need daily balance snapshots
    const results = await sql<Array<{
      account_name: string;
      paid_date: string;
      amount: number;
    }>>`
      SELECT
        account_name,
        paid_date,
        amount
      FROM history
      WHERE
        account_name IN ${sql(Array.from(accountNames))}
        AND paid_date >= NOW() - INTERVAL '90 days'
        AND status = 'R'
      ORDER BY paid_date ASC
    `;

    // Group transactions by account
    const accountTransactions = new Map<string, Array<{ date: Date; amount: number }>>();

    results.forEach(row => {
      if (!accountTransactions.has(row.account_name)) {
        accountTransactions.set(row.account_name, []);
      }
      accountTransactions.get(row.account_name)!.push({
        date: new Date(row.paid_date),
        amount: row.amount
      });
    });

    // Calculate analytics per account
    const accountAnalytics: AccountAnalytics[] = [];

    for (const accountName of accountNames) {
      const transactions = accountTransactions.get(accountName) || [];
      const currentBalance = currentBalances.get(accountName) || 0;

      if (transactions.length === 0) {
        // No history - use current balance only
        accountAnalytics.push({
          accountName,
          currentBalance,
          lowestBalance: currentBalance,
          highestBalance: currentBalance,
          avgBalance: currentBalance,
          volatilityScore: 0,
          daysAnalyzed: 0
        });
        continue;
      }

      // Reconstruct balance history by working backwards from current balance
      const balanceHistory: number[] = [currentBalance];
      let runningBalance = currentBalance;

      // Work backwards through transactions
      for (let i = transactions.length - 1; i >= 0; i--) {
        runningBalance -= transactions[i].amount;
        balanceHistory.unshift(runningBalance);
      }

      // Calculate metrics
      const lowestBalance = Math.min(...balanceHistory);
      const highestBalance = Math.max(...balanceHistory);
      const avgBalance = balanceHistory.reduce((sum, b) => sum + b, 0) / balanceHistory.length;

      // Volatility: standard deviation normalized to 0-100 scale
      const variance = balanceHistory.reduce((sum, b) => sum + Math.pow(b - avgBalance, 2), 0) / balanceHistory.length;
      const stdDev = Math.sqrt(variance);
      const volatilityScore = Math.min(100, Math.round((stdDev / Math.max(1, avgBalance)) * 100));

      accountAnalytics.push({
        accountName,
        currentBalance,
        lowestBalance,
        highestBalance,
        avgBalance: Math.round(avgBalance),
        volatilityScore,
        daysAnalyzed: transactions.length
      });
    }

    // Calculate overall metrics
    const overallLowestBalance = Math.min(...accountAnalytics.map(a => a.lowestBalance));
    const overallHighestBalance = Math.max(...accountAnalytics.map(a => a.highestBalance));
    const overallAvgBalance = Math.round(
      accountAnalytics.reduce((sum, a) => sum + a.avgBalance, 0) / accountAnalytics.length
    );

    // Count critically low days (reconstructed total balance < $100)
    const criticallyLowDays = 0; // Simplified for now - would need daily reconstruction

    // Determine trend direction
    const recentAvg = accountAnalytics.reduce((sum, a) => sum + a.currentBalance, 0) / accountAnalytics.length;
    const historicalAvg = overallAvgBalance;
    const trendDirection =
      recentAvg > historicalAvg * 1.1 ? 'improving' :
      recentAvg < historicalAvg * 0.9 ? 'declining' :
      'stable';

    return {
      accounts: accountAnalytics,
      overallLowestBalance,
      overallHighestBalance,
      overallAvgBalance,
      criticallyLowDays,
      trendDirection
    };

  } catch (error) {
    console.error('Error calculating account analytics:', error);
    // Return safe defaults on error
    return {
      accounts: [],
      overallLowestBalance: 0,
      overallHighestBalance: 0,
      overallAvgBalance: 0,
      criticallyLowDays: 0,
      trendDirection: 'stable'
    };
  }
}

// Validation schemas
const AnalyzeRequestSchema = z.object({
  itemEvents: z.array(z.object({
    id: z.string(),
    nm: z.string(),
    amt: z.number(),
    sts: z.enum(['S', 'P', 'R']),
    account: z.object({
      nm: z.string(),
      bal: z.number()
    }).optional(),
    totals: z.array(z.object({
      nm: z.string(),
      bal: z.number()
    })).optional(),
    category: z.object({
      nm: z.string(),
      typ: z.enum(['I', 'E', 'T'])
    }).optional(),
    schedule: z.object({
      amt: z.number(),
      rep: z.boolean()
    }).optional(),
    bnk: z.string().optional()
  }))
});

const AnalyticsEventSchema = z.object({
  affiliateId: z.string(),
  eventType: z.enum(['opportunity_shown', 'opportunity_clicked', 'opportunity_dismissed', 'conversion_reported']),
  context: z.record(z.string(), z.unknown()).optional().default({}),
  sessionId: z.string().optional()
});

/**
 * POST /api/opportunities/analyze
 *
 * Analyzes user's budget data and returns applicable affiliate opportunities.
 *
 * Security:
 * - Requires authentication (requireAuth middleware)
 * - User can only analyze their own data
 *
 * Request Body:
 * {
 *   "itemEvents": [...]  // Reduced payload from frontend
 * }
 *
 * Response:
 * {
 *   "opportunities": [...],  // Matched opportunities
 *   "summary": {...}         // Analysis summary
 * }
 */
router.post('/analyze', async (c) => {
  // Get authenticated user
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  // Ensure user exists in PostgreSQL
  await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = AnalyzeRequestSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid request data',
      cause: validationResult.error
    });
  }

  const { itemEvents } = validationResult.data;

  // Validate we have data to analyze
  if (itemEvents.length === 0) {
    return c.json({
      opportunities: [],
      summary: {
        totalOpportunitiesFound: 0,
        totalPotentialCommission: 0,
        categoriesTriggered: [],
        checkingBalance: 0,
        savingsBalance: 0,
        monthlyIncome: 0,
        monthlyExpenses: 0,
        monthlySurplus: 0,
        subscriptionCount: 0,
        businessIncomeDetected: false,
        debtPaymentsDetected: false
      }
    });
  }

  try {
    // Fetch affiliates from database (Tier 0 only for now)
    const affiliatesRepo = new AffiliatesRepository(sql);
    const affiliates = await affiliatesRepo.findByTier(0);

    // Early return if no affiliates configured
    if (affiliates.length === 0) {
      return c.json({
        opportunities: [],
        summary: {
          totalOpportunitiesFound: 0,
          totalPotentialCommission: 0,
          categoriesTriggered: [],
          checkingBalance: 0,
          savingsBalance: 0,
          monthlyIncome: 0,
          monthlyExpenses: 0,
          monthlySurplus: 0,
          subscriptionCount: 0,
          businessIncomeDetected: false,
          debtPaymentsDetected: false
        }
      });
    }

    // Get PostgreSQL user for AI usage tracking
    const user = c.get('user');
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Perform imperative analysis on account balances
    // Calculate financial health metrics from history to help AI make better decisions
    const accountAnalysis = await calculateAccountAnalytics(pgUser.id, itemEvents);

    // Build AI messages with context caching support
    // System prompt (affiliate catalog) is cached for 6 hours to reduce costs by 75%
    const { messages, cacheConfig } = OpportunityAnalyzerService.buildMessagesForCache(
      itemEvents as ItemEvent[],
      affiliates,
      accountAnalysis
    );

    // Log full prompt for debugging (system prompt + user data)
    console.log('[Opportunities] === SYSTEM PROMPT ===');
    console.log(cacheConfig.systemPrompt);
    console.log('[Opportunities] === USER MESSAGE ===');
    console.log(messages[0].content);
    console.log('[Opportunities] === END PROMPT ===');

    // Use tracked AI provider with context caching for cost efficiency
    const aiProvider = createTrackedAIProvider(options);
    const aiResponse = await aiProvider.getCompletionWithCache(
      pgUser.id,
      'opportunities-analyze',
      messages,
      cacheConfig,
      'low', // Use low reasoning level (Gemini Flash) for cost efficiency
      0.1,   // Low temperature for consistent classification
      c.get('correlationId')
    );

    // Log cache effectiveness for monitoring
    if (aiResponse.cacheInfo) {
      console.log(
        `[Opportunities] Cache ${aiResponse.cacheInfo.cacheHit ? 'HIT' : 'MISS'}: ` +
        `${aiResponse.cacheInfo.cachedTokens} tokens cached`
      );
    }

    // Log AI response
    console.log('[Opportunities] === AI RESPONSE ===');
    console.log(aiResponse.content);
    console.log('[Opportunities] === END RESPONSE ===');

    // Parse and validate AI response
    const analysis = OpportunityAnalyzerService.parseResponse(aiResponse.content);

    // Return results
    return c.json(analysis);

  } catch (error) {
    console.error('Opportunity analysis error:', error);

    // Don't expose internal errors to client
    throw new HTTPException(500, {
      message: 'Failed to analyze opportunities. Please try again later.'
    });
  }
});

/**
 * GET /api/opportunities/available
 *
 * Quick check if any affiliate programs are configured.
 * Frontend should call this before calling /analyze to avoid unnecessary AI costs.
 *
 * Security:
 * - Requires authentication
 *
 * Response:
 * {
 *   "available": boolean,
 *   "count": number
 * }
 */
router.get('/available', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);
    const count = await affiliatesRepo.countByTier();
    const totalCount = count.reduce((sum, tier) => sum + tier.count, 0);

    return c.json({
      available: totalCount > 0,
      count: totalCount
    });
  } catch (error) {
    console.error('Error checking affiliate availability:', error);
    // Return false on error to prevent unnecessary AI calls
    return c.json({
      available: false,
      count: 0
    });
  }
});

/**
 * GET /api/opportunities/affiliates
 *
 * Returns list of available affiliate programs for UI display.
 *
 * Security:
 * - Requires authentication
 *
 * Query Parameters:
 * - tier: Filter by tier (0, 1, 2, 3)
 * - category: Filter by category
 *
 * Response:
 * {
 *   "affiliates": [...]
 * }
 */
router.get('/affiliates', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);

    // Get query parameters
    const tierParam = c.req.query('tier');
    const categoryParam = c.req.query('category');

    // Fetch affiliates
    let affiliates;

    if (categoryParam) {
      affiliates = await affiliatesRepo.findByCategory(categoryParam);
    } else if (tierParam) {
      const tier = parseInt(tierParam, 10);
      if (isNaN(tier) || tier < 0 || tier > 3) {
        throw new HTTPException(400, { message: 'Invalid tier parameter' });
      }
      affiliates = await affiliatesRepo.findByTier(tier);
    } else {
      affiliates = await affiliatesRepo.findAllEnabled();
    }

    // Format for UI
    const formattedAffiliates = affiliatesRepo.formatForUi(affiliates);

    return c.json({
      affiliates: formattedAffiliates,
      count: formattedAffiliates.length
    });

  } catch (error) {
    console.error('Error fetching affiliates:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch affiliates'
    });
  }
});

/**
 * GET /api/opportunities/stats
 *
 * Returns statistics about available affiliate programs.
 *
 * Security:
 * - Requires authentication
 *
 * Response:
 * {
 *   "totalAffiliates": 37,
 *   "byTier": [...],
 *   "byCategory": [...]
 * }
 */
router.get('/stats', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);

    const byTier = await affiliatesRepo.countByTier();

    const byCategory = await sql<Array<{ category: string; count: number }>>`
      SELECT category, COUNT(*) as count
      FROM affiliates
      WHERE enabled = true
      GROUP BY category
      ORDER BY count DESC
    `;

    const [{ total }] = await sql<[{ total: number }]>`
      SELECT COUNT(*) as total
      FROM affiliates
      WHERE enabled = true
    `;

    return c.json({
      totalAffiliates: total,
      byTier,
      byCategory
    });

  } catch (error) {
    console.error('Error fetching stats:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch statistics'
    });
  }
});

/**
 * POST /api/opportunities/analytics
 *
 * Track affiliate opportunity interaction events.
 * Used for data-driven optimization of recommendations.
 *
 * Security:
 * - Requires authentication
 * - User can only track their own events
 *
 * Request Body:
 * {
 *   "affiliateId": "hysa-cit-bank",
 *   "eventType": "opportunity_shown" | "opportunity_clicked" | "opportunity_dismissed" | "conversion_reported",
 *   "context": {...},  // Optional metadata
 *   "sessionId": "..."  // Optional session tracking
 * }
 */
router.post('/analytics', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = AnalyticsEventSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid analytics data',
      cause: validationResult.error
    });
  }

  const { affiliateId, eventType, context, sessionId } = validationResult.data;

  try {
    await sql`
      INSERT INTO affiliate_analytics (
        user_id,
        affiliate_id,
        event_type,
        context,
        session_id,
        correlation_id
      ) VALUES (
        ${pgUser.id},
        ${affiliateId},
        ${eventType},
        ${sql.json((context || {}) as never)},
        ${sessionId || null},
        ${c.get('correlationId') || null}
      )
    `;

    return c.json({ success: true });

  } catch (error) {
    console.error('Error tracking analytics event:', error);
    throw new HTTPException(500, {
      message: 'Failed to track event'
    });
  }
});

/**
 * GET /api/opportunities/analytics/performance
 *
 * Get affiliate performance metrics (last 30 days).
 * Returns CTR, conversion rates, revenue estimates.
 *
 * Security:
 * - Requires authentication
 *
 * Response:
 * {
 *   "performance": [...]
 * }
 */
router.get('/analytics/performance', async (c) => {
  try {
    const performance = await sql`
      SELECT
        affiliate_id,
        name,
        category,
        commission_amount,
        tier,
        impressions,
        clicks,
        dismissals,
        conversions,
        ctr_percent,
        conversion_percent,
        avg_confidence,
        avg_position,
        avg_view_duration_seconds,
        estimated_revenue
      FROM v_affiliate_performance
      ORDER BY clicks DESC
      LIMIT 50
    `;

    return c.json({ performance });

  } catch (error) {
    console.error('Error fetching performance data:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch performance data'
    });
  }
});

/**
 * GET /api/opportunities/analytics/insights
 *
 * Get actionable insights for optimization.
 * Includes top performers, underperformers, and recommendations.
 *
 * Security:
 * - Requires authentication
 *
 * Response:
 * {
 *   "topPerformers": [...],
 *   "underperformers": [...],
 *   "userEngagement": {...}
 * }
 */
router.get('/analytics/insights', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  try {
    // Top 5 performers
    const topPerformers = await sql`
      SELECT
        affiliate_id,
        name,
        category,
        ctr_percent,
        impressions,
        clicks,
        estimated_revenue
      FROM v_affiliate_performance
      WHERE impressions > 10
      ORDER BY ctr_percent DESC NULLS LAST
      LIMIT 5
    `;

    // Bottom 5 performers (shown but not clicked)
    const underperformers = await sql`
      SELECT
        affiliate_id,
        name,
        category,
        ctr_percent,
        impressions,
        clicks,
        avg_confidence
      FROM v_affiliate_performance
      WHERE impressions > 10
      ORDER BY ctr_percent ASC NULLS LAST
      LIMIT 5
    `;

    // User engagement stats
    const [userEngagement] = await sql`
      SELECT
        shown_count,
        click_count,
        unique_opportunities_seen,
        engagement_rate,
        engagement_segment
      FROM v_user_engagement
      WHERE user_id = ${pgUser.id}
    `;

    // Overall stats (last 30 days)
    const [overallStats] = await sql<[{
      total_impressions: number;
      total_clicks: number;
      total_conversions: number;
      avg_ctr: number;
    }]>`
      SELECT
        COUNT(*) FILTER (WHERE event_type = 'opportunity_shown') as total_impressions,
        COUNT(*) FILTER (WHERE event_type = 'opportunity_clicked') as total_clicks,
        COUNT(*) FILTER (WHERE event_type = 'conversion_reported') as total_conversions,
        ROUND(
          (COUNT(*) FILTER (WHERE event_type = 'opportunity_clicked')::float /
           NULLIF(COUNT(*) FILTER (WHERE event_type = 'opportunity_shown'), 0) * 100)::numeric,
          2
        ) as avg_ctr
      FROM affiliate_analytics
      WHERE created_at > NOW() - INTERVAL '30 days'
    `;

    return c.json({
      topPerformers,
      underperformers,
      userEngagement: userEngagement || {
        shown_count: 0,
        click_count: 0,
        unique_opportunities_seen: 0,
        engagement_rate: 0,
        engagement_segment: 'new'
      },
      overallStats: overallStats || {
        total_impressions: 0,
        total_clicks: 0,
        total_conversions: 0,
        avg_ctr: 0
      }
    });

  } catch (error) {
    console.error('Error fetching insights:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch insights'
    });
  }
});

export default router;
