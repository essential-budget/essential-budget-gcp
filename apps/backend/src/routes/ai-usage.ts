/**
 * AI Usage API Routes
 *
 * Provides endpoints for users to check their AI credit usage and limits.
 * User-facing allowance data speaks CREDITS only (v2 pricing D7: 1 credit =
 * 1 cent internally); the raw cent fields that ride along are internal
 * accounting diagnostics and must never be rendered as dollars.
 */

import { Hono } from 'hono';
import { requirePremium, requireAuth } from '../middleware/auth';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { getMonthlyTokenLimit } from '../lib/config/ai-pricing.config';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { AI_CREDITS_MONTHLY } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string };
}>();

/**
 * GET /api/ai-usage/current
 * Get current allowance-window AI usage for the authenticated user. The
 * `usage.credits` view is the user-facing meter; the token/cent fields are
 * internal diagnostics (see TrackedAIProvider.getUserUsage).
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
 * Get AI usage history for authenticated user. Entries carry raw internal
 * cent costs; no dollar-formatted strings (D7).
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

    return c.json({
      success: true,
      history,
      count: history.length,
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
 * Get aggregated AI usage statistics. Raw internal cent costs only; no
 * dollar-formatted strings (D7).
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

    return c.json({
      success: true,
      stats,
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
 * Get the caller's monthly allowance. The user-facing description speaks
 * credits (D7); the token limit rides along as the internal backstop figure
 * for diagnostics.
 *
 * `resetDate` is the END of the caller's own allowance window, resolved
 * through the same `getAllowanceWindow` that every gate spends against
 * (defect D-058). Allowances reset on the day of month Premium was first
 * activated, falling back to the signup day - never the 1st of the calendar
 * month, which this route used to report and which is wrong for roughly
 * twenty-nine users in thirty.
 */
app.get('/limit', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId');
  const { createSubscriptionService } = await import(
    '../lib/services/subscription.service'
  );
  const aiUsageRepo = createAIUsageRepository(getRepositoryOptions(c));
  const [status, window] = await Promise.all([
    createSubscriptionService().getSubscriptionStatus(pgUserId),
    aiUsageRepo.getAllowanceWindow(pgUserId),
  ]);
  const tokenBackstopLimit = getMonthlyTokenLimit(status.isPremium);

  return c.json({
    success: true,
    creditsMonthly: AI_CREDITS_MONTHLY,
    description: `Your plan includes ${AI_CREDITS_MONTHLY} AI credits per month`,
    tokenBackstopLimit,
    resetDate: window.resetsAt.toISOString(),
  });
});

export default app;
