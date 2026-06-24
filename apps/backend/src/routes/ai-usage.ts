/**
 * AI Usage API Routes
 *
 * Provides endpoints for users to check their AI token usage and limits
 */

import { Hono } from 'hono';
import { requirePremium, requireAuth } from '../middleware/auth';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  getMonthlyTokenLimit,
  formatCost,
} from '../lib/config/ai-pricing.config';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string };
}>();

/**
 * GET /api/ai-usage/current
 * Get current month's AI usage for authenticated user
 */
app.get('/current', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId');

  try {
    const trackedAIProvider = createTrackedAIProvider();
    const usage = await trackedAIProvider.getUserUsage(pgUserId);
    return c.json({
      success: true,
      usage,
    });
  } catch (error) {
    console.error('[AI Usage] Error fetching current usage:', error);
    return c.json(
      {
        success: false,
        error: 'Failed to fetch AI usage',
      },
      500,
    );
  }
});

/**
 * GET /api/ai-usage/history
 * Get AI usage history for authenticated user
 */
app.get('/history', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId');
  const limit = parseInt(c.req.query('limit') || '100');
  const offset = parseInt(c.req.query('offset') || '0');

  try {
    const options = getRepositoryOptions(c);
    const aiUsageRepo = createAIUsageRepository(options);
    const history = await aiUsageRepo.getUserUsageHistory(
      pgUserId,
      Math.min(limit, 1000), // Cap at 1000 for performance
      offset,
    );

    // Format costs for display
    const formattedHistory = history.map((entry) => ({
      ...entry,
      costFormatted: formatCost(entry.totalCostCents),
      promptCostFormatted: formatCost(entry.promptCostCents),
      completionCostFormatted: formatCost(entry.completionCostCents),
    }));

    return c.json({
      success: true,
      history: formattedHistory,
      count: formattedHistory.length,
      limit,
      offset,
    });
  } catch (error) {
    console.error('[AI Usage] Error fetching history:', error);
    return c.json(
      {
        success: false,
        error: 'Failed to fetch usage history',
      },
      500,
    );
  }
});

/**
 * GET /api/ai-usage/stats
 * Get aggregated AI usage statistics
 */
app.get('/stats', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId');
  const startDate = c.req.query('startDate');
  const endDate = c.req.query('endDate');

  try {
    const options = getRepositoryOptions(c);
    const aiUsageRepo = createAIUsageRepository(options);
    const stats = await aiUsageRepo.getUserUsageStats(
      pgUserId,
      startDate ? new Date(startDate) : undefined,
      endDate ? new Date(endDate) : undefined,
    );

    // Format costs
    const formattedStats = {
      ...stats,
      totalCostFormatted: formatCost(stats.totalCostCents),
      byEndpoint: Object.fromEntries(
        Object.entries(stats.byEndpoint).map(([key, value]) => [
          key,
          {
            ...value,
            costFormatted: formatCost(value.costCents),
          },
        ]),
      ),
      byModel: Object.fromEntries(
        Object.entries(stats.byModel).map(([key, value]) => [
          key,
          {
            ...value,
            costFormatted: formatCost(value.costCents),
          },
        ]),
      ),
    };

    return c.json({
      success: true,
      stats: formattedStats,
    });
  } catch (error) {
    console.error('[AI Usage] Error fetching stats:', error);
    return c.json(
      {
        success: false,
        error: 'Failed to fetch usage statistics',
      },
      500,
    );
  }
});

/**
 * GET /api/ai-usage/limit
 * Get the caller's tier-aware monthly token limit
 */
app.get('/limit', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId');
  const { createSubscriptionService } = await import(
    '../lib/services/subscription.service'
  );
  const status =
    await createSubscriptionService().getSubscriptionStatus(pgUserId);
  const limit = getMonthlyTokenLimit(status.isPremium);

  return c.json({
    success: true,
    limit,
    limitFormatted: limit.toLocaleString(),
    description: `Your plan includes ${limit.toLocaleString()} AI tokens per month`,
    resetDate: new Date(
      new Date().getFullYear(),
      new Date().getMonth() + 1,
      1,
    ).toISOString(),
  });
});

export default app;
