/**
 * AI Usage Admin API Routes
 *
 * Provides endpoints for admin dashboards to monitor aggregate AI usage metrics
 * These endpoints should be protected by admin authentication in production
 */

import { Hono } from 'hono';
import { sql } from '../db/config';
import { formatCost } from '../lib/config/gemini-pricing.config';
import { requireAuth } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{ Variables: { user: DecodedIdToken } }>();

// TODO: Add admin authentication middleware
// For now, these endpoints are protected by regular auth
// In production, add role-based access control to ensure only admins can access

/**
 * GET /api/ai-usage-admin/overview
 * Get overall system-wide AI usage statistics
 */
app.get('/overview', requireAuth, async (c) => {
  try {
    const result = await sql<{
      total_users: string;
      total_requests: string;
      total_tokens: string;
      total_prompt_tokens: string;
      total_completion_tokens: string;
      total_cost_cents: string;
      avg_tokens_per_request: string;
      avg_cost_per_user_cents: string;
    }[]>`
      SELECT
        COUNT(DISTINCT user_id)::TEXT AS total_users,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS total_completion_tokens,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents,
        COALESCE(AVG(total_tokens), 0)::TEXT AS avg_tokens_per_request,
        COALESCE(SUM(total_cost_cents) / NULLIF(COUNT(DISTINCT user_id), 0), 0)::TEXT AS avg_cost_per_user_cents
      FROM ai_usage
      WHERE created_at >= date_trunc('month', CURRENT_TIMESTAMP)
    `;

    const row = result[0];
    return c.json({
      success: true,
      overview: {
        totalUsers: parseInt(row.total_users),
        totalRequests: parseInt(row.total_requests),
        totalTokens: parseInt(row.total_tokens),
        totalPromptTokens: parseInt(row.total_prompt_tokens),
        totalCompletionTokens: parseInt(row.total_completion_tokens),
        totalCostUSD: parseInt(row.total_cost_cents) / 100,
        avgTokensPerRequest: Math.round(parseFloat(row.avg_tokens_per_request)),
        avgCostPerUserUSD: parseInt(row.avg_cost_per_user_cents) / 100,
        promptToCompletionRatio:
          parseInt(row.total_prompt_tokens) / Math.max(1, parseInt(row.total_completion_tokens)),
      }
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching overview:', error);
    return c.json({ success: false, error: 'Failed to fetch overview' }, 500);
  }
});

/**
 * GET /api/ai-usage-admin/top-users
 * Get top AI consuming users
 */
app.get('/top-users', requireAuth, async (c) => {
  const limit = parseInt(c.req.query('limit') || '20');

  try {
    const result = await sql<{
      user_id: string;
      email: string;
      total_requests: string;
      total_tokens: string;
      prompt_tokens: string;
      completion_tokens: string;
      total_cost_cents: string;
    }[]>`
      SELECT
        au.user_id,
        u.email,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(au.total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(au.prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(au.completion_tokens), 0)::TEXT AS completion_tokens,
        COALESCE(SUM(au.total_cost_cents), 0)::TEXT AS total_cost_cents
      FROM ai_usage au
      JOIN users u ON au.user_id = u.id
      WHERE au.created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      GROUP BY au.user_id, u.email
      ORDER BY SUM(au.total_tokens) DESC
      LIMIT ${limit}
    `;

    const topUsers = result.map(row => ({
      userId: row.user_id,
      email: row.email,
      totalRequests: parseInt(row.total_requests),
      totalTokens: parseInt(row.total_tokens),
      promptTokens: parseInt(row.prompt_tokens),
      completionTokens: parseInt(row.completion_tokens),
      totalCostUSD: parseInt(row.total_cost_cents) / 100,
      totalCostFormatted: formatCost(parseInt(row.total_cost_cents)),
    }));

    return c.json({
      success: true,
      topUsers,
      count: topUsers.length,
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching top users:', error);
    return c.json({ success: false, error: 'Failed to fetch top users' }, 500);
  }
});

/**
 * GET /api/ai-usage-admin/by-endpoint
 * Get usage breakdown by endpoint
 */
app.get('/by-endpoint', requireAuth, async (c) => {
  try {
    const result = await sql<{
      endpoint: string;
      total_requests: string;
      total_tokens: string;
      prompt_tokens: string;
      completion_tokens: string;
      total_cost_cents: string;
      avg_response_time_ms: string;
    }[]>`
      SELECT
        endpoint,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS completion_tokens,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents,
        COALESCE(AVG(response_time_ms), 0)::TEXT AS avg_response_time_ms
      FROM ai_usage
      WHERE created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      GROUP BY endpoint
      ORDER BY SUM(total_tokens) DESC
    `;

    const byEndpoint = result.map(row => ({
      endpoint: row.endpoint,
      totalRequests: parseInt(row.total_requests),
      totalTokens: parseInt(row.total_tokens),
      promptTokens: parseInt(row.prompt_tokens),
      completionTokens: parseInt(row.completion_tokens),
      totalCostUSD: parseInt(row.total_cost_cents) / 100,
      avgResponseTimeMs: Math.round(parseFloat(row.avg_response_time_ms)),
      promptToCompletionRatio:
        parseInt(row.prompt_tokens) / Math.max(1, parseInt(row.completion_tokens)),
    }));

    return c.json({
      success: true,
      byEndpoint,
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching by endpoint:', error);
    return c.json({ success: false, error: 'Failed to fetch endpoint breakdown' }, 500);
  }
});

/**
 * GET /api/ai-usage-admin/by-model
 * Get usage breakdown by model
 */
app.get('/by-model', requireAuth, async (c) => {
  try {
    const result = await sql<{
      model: string;
      total_requests: string;
      total_tokens: string;
      prompt_tokens: string;
      completion_tokens: string;
      total_cost_cents: string;
    }[]>`
      SELECT
        model,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS completion_tokens,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents
      FROM ai_usage
      WHERE created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      GROUP BY model
      ORDER BY SUM(total_tokens) DESC
    `;

    const byModel = result.map(row => ({
      model: row.model,
      totalRequests: parseInt(row.total_requests),
      totalTokens: parseInt(row.total_tokens),
      promptTokens: parseInt(row.prompt_tokens),
      completionTokens: parseInt(row.completion_tokens),
      totalCostUSD: parseInt(row.total_cost_cents) / 100,
      promptToCompletionRatio:
        parseInt(row.prompt_tokens) / Math.max(1, parseInt(row.completion_tokens)),
    }));

    return c.json({
      success: true,
      byModel,
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching by model:', error);
    return c.json({ success: false, error: 'Failed to fetch model breakdown' }, 500);
  }
});

/**
 * GET /api/ai-usage-admin/daily-trend
 * Get daily usage trend for the current month
 */
app.get('/daily-trend', requireAuth, async (c) => {
  try {
    const result = await sql<{
      date: Date;
      total_requests: string;
      total_tokens: string;
      prompt_tokens: string;
      completion_tokens: string;
      total_cost_cents: string;
      unique_users: string;
    }[]>`
      SELECT
        date_trunc('day', created_at) AS date,
        COUNT(*)::TEXT AS total_requests,
        COALESCE(SUM(total_tokens), 0)::TEXT AS total_tokens,
        COALESCE(SUM(prompt_tokens), 0)::TEXT AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0)::TEXT AS completion_tokens,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS total_cost_cents,
        COUNT(DISTINCT user_id)::TEXT AS unique_users
      FROM ai_usage
      WHERE created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      GROUP BY date_trunc('day', created_at)
      ORDER BY date ASC
    `;

    const dailyTrend = result.map(row => ({
      date: row.date.toISOString(),
      totalRequests: parseInt(row.total_requests),
      totalTokens: parseInt(row.total_tokens),
      promptTokens: parseInt(row.prompt_tokens),
      completionTokens: parseInt(row.completion_tokens),
      totalCostUSD: parseInt(row.total_cost_cents) / 100,
      uniqueUsers: parseInt(row.unique_users),
    }));

    return c.json({
      success: true,
      dailyTrend,
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching daily trend:', error);
    return c.json({ success: false, error: 'Failed to fetch daily trend' }, 500);
  }
});

/**
 * GET /api/ai-usage-admin/errors
 * Get recent AI errors
 */
app.get('/errors', requireAuth, async (c) => {
  const limit = parseInt(c.req.query('limit') || '50');

  try {
    const result = await sql<{
      id: string;
      user_id: string;
      email: string;
      endpoint: string;
      model: string;
      error: string;
      created_at: Date;
    }[]>`
      SELECT
        au.id,
        au.user_id,
        u.email,
        au.endpoint,
        au.model,
        au.error,
        au.created_at
      FROM ai_usage au
      JOIN users u ON au.user_id = u.id
      WHERE au.error IS NOT NULL
        AND au.created_at >= date_trunc('month', CURRENT_TIMESTAMP)
      ORDER BY au.created_at DESC
      LIMIT ${limit}
    `;

    const errors = result.map(row => ({
      id: row.id,
      userId: row.user_id,
      email: row.email,
      endpoint: row.endpoint,
      model: row.model,
      error: row.error,
      createdAt: row.created_at.toISOString(),
    }));

    return c.json({
      success: true,
      errors,
      count: errors.length,
    });
  } catch (error) {
    console.error('[AI Usage Admin] Error fetching errors:', error);
    return c.json({ success: false, error: 'Failed to fetch errors' }, 500);
  }
});

export default app;