/**
 * Admin Users API Routes
 *
 * User management and analytics endpoints
 */

import { Hono } from 'hono';
import { sql } from '../../db/config';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply admin authentication to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

/**
 * GET /api/admin/users/list
 * Get paginated list of users
 */
app.get('/list', async (c) => {
  try {
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '20');
    const offset = (page - 1) * limit;
    const search = c.req.query('search');
    const status = c.req.query('status');

    let whereConditions = ['1=1'];

    if (search) {
      whereConditions.push(`(email ILIKE '%${search}%' OR display_name ILIKE '%${search}%')`);
    }

    if (status === 'active') {
      whereConditions.push(`last_login >= CURRENT_DATE - INTERVAL '30 days'`);
    } else if (status === 'inactive') {
      whereConditions.push(`last_login < CURRENT_DATE - INTERVAL '30 days' OR last_login IS NULL`);
    }

    const users = await sql`
      SELECT
        u.id,
        u.email,
        u.display_name,
        u.photo_url,
        u.created_at,
        u.last_login,
        u.preferences,
        s.status AS subscription_status,
        s.product_id AS subscription_product,
        s.price_cents AS subscription_price,
        (
          SELECT COUNT(*)
          FROM budgets b
          WHERE b.user_id = u.id
        ) AS budget_count,
        (
          SELECT COUNT(*)
          FROM ai_usage ai
          WHERE ai.user_id = u.id
            AND ai.created_at >= date_trunc('month', CURRENT_DATE)
        ) AS ai_calls_this_month,
        (
          SELECT COALESCE(SUM(total_cost_cents), 0)
          FROM ai_usage ai
          WHERE ai.user_id = u.id
            AND ai.created_at >= date_trunc('month', CURRENT_DATE)
        ) AS ai_cost_cents_this_month
      FROM users u
      LEFT JOIN subscriptions s ON u.id = s.user_id AND s.status = 'active'
      WHERE ${sql.unsafe(whereConditions.join(' AND '))}
      ORDER BY u.created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const totalCount = await sql`
      SELECT COUNT(*) AS count
      FROM users
      WHERE ${sql.unsafe(whereConditions.join(' AND '))}
    `;

    return c.json({
      users: users.map(u => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name,
        photoUrl: u.photo_url,
        createdAt: u.created_at,
        lastLogin: u.last_login,
        subscription: {
          status: u.subscription_status,
          product: u.subscription_product,
          priceCents: u.subscription_price ? parseInt(u.subscription_price) : null,
        },
        stats: {
          budgetCount: parseInt(u.budget_count),
          aiCallsThisMonth: parseInt(u.ai_calls_this_month),
          aiCostCentsThisMonth: parseInt(u.ai_cost_cents_this_month),
        },
      })),
      pagination: {
        page,
        limit,
        total: parseInt(totalCount[0].count),
        totalPages: Math.ceil(parseInt(totalCount[0].count) / limit),
      },
    });
  } catch (error) {
    console.error('Users list error:', error);
    return c.json({ error: 'Failed to fetch users' }, 500);
  }
});

/**
 * GET /api/admin/users/details/:id
 * Get detailed user information
 */
app.get('/details/:id', async (c) => {
  try {
    const userId = c.req.param('id');

    // Get user details
    const userResult = await sql`
      SELECT
        u.*,
        s.status AS subscription_status,
        s.product_id AS subscription_product,
        s.price_cents AS subscription_price,
        s.current_period_start,
        s.current_period_end
      FROM users u
      LEFT JOIN subscriptions s ON u.id = s.user_id AND s.status = 'active'
      WHERE u.id = ${userId}
    `;

    if (userResult.length === 0) {
      return c.json({ error: 'User not found' }, 404);
    }

    const user = userResult[0];

    // Get user's recent activity
    const recentActivity = await sql`
      SELECT
        'budget_created' AS type,
        b.id AS entity_id,
        b.name AS entity_name,
        b.created_at AS timestamp
      FROM budgets b
      WHERE b.user_id = ${userId}
        AND b.created_at >= CURRENT_DATE - INTERVAL '30 days'
      UNION ALL
      SELECT
        'ai_usage' AS type,
        a.id AS entity_id,
        a.endpoint AS entity_name,
        a.created_at AS timestamp
      FROM ai_usage a
      WHERE a.user_id = ${userId}
        AND a.created_at >= CURRENT_DATE - INTERVAL '30 days'
      ORDER BY timestamp DESC
      LIMIT 20
    `;

    // Get AI usage statistics
    const aiStats = await sql`
      SELECT
        COUNT(*) AS total_calls,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(total_cost_cents), 0) AS total_cost_cents,
        COALESCE(AVG(response_time_ms), 0) AS avg_response_time,
        COUNT(DISTINCT endpoint) AS unique_endpoints,
        COUNT(CASE WHEN error IS NOT NULL THEN 1 END) AS error_count
      FROM ai_usage
      WHERE user_id = ${userId}
        AND created_at >= date_trunc('month', CURRENT_DATE)
    `;

    // Get budget statistics
    const budgetStats = await sql`
      SELECT
        COUNT(DISTINCT b.id) AS budget_count,
        COUNT(DISTINCT a.id) AS account_count,
        COUNT(DISTINCT c.id) AS category_count,
        COUNT(DISTINCT i.id) AS item_count
      FROM budgets b
      LEFT JOIN accounts a ON b.id = a.budget_id
      LEFT JOIN categories c ON b.id = c.budget_id
      LEFT JOIN items i ON b.id = i.budget_id
      WHERE b.user_id = ${userId}
    `;

    return c.json({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
        photoUrl: user.photo_url,
        createdAt: user.created_at,
        lastLogin: user.last_login,
        preferences: user.preferences,
        subscription: {
          status: user.subscription_status,
          product: user.subscription_product,
          priceCents: user.subscription_price ? parseInt(user.subscription_price) : null,
          currentPeriodStart: user.current_period_start,
          currentPeriodEnd: user.current_period_end,
        },
      },
      activity: recentActivity.map(a => ({
        type: a.type,
        entityId: a.entity_id,
        entityName: a.entity_name,
        timestamp: a.timestamp,
      })),
      aiUsage: {
        totalCalls: parseInt(aiStats[0].total_calls),
        totalTokens: parseInt(aiStats[0].total_tokens),
        totalCostCents: parseInt(aiStats[0].total_cost_cents),
        avgResponseTime: parseFloat(aiStats[0].avg_response_time),
        uniqueEndpoints: parseInt(aiStats[0].unique_endpoints),
        errorCount: parseInt(aiStats[0].error_count),
      },
      budgets: {
        budgetCount: parseInt(budgetStats[0].budget_count),
        accountCount: parseInt(budgetStats[0].account_count),
        categoryCount: parseInt(budgetStats[0].category_count),
        itemCount: parseInt(budgetStats[0].item_count),
      },
    });
  } catch (error) {
    console.error('User details error:', error);
    return c.json({ error: 'Failed to fetch user details' }, 500);
  }
});

/**
 * GET /api/admin/users/activity/:id
 * Get user activity logs
 */
app.get('/activity/:id', async (c) => {
  try {
    const userId = c.req.param('id');
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '50');
    const offset = (page - 1) * limit;

    const activities = await sql`
      SELECT
        'budget_created' AS type,
        b.id AS entity_id,
        b.name AS details,
        b.created_at AS timestamp
      FROM budgets b
      WHERE b.user_id = ${userId}
      UNION ALL
      SELECT
        'item_created' AS type,
        i.id AS entity_id,
        i.name AS details,
        i.created_at AS timestamp
      FROM items i
      JOIN budgets b ON i.budget_id = b.id
      WHERE b.user_id = ${userId}
      UNION ALL
      SELECT
        'ai_usage' AS type,
        a.id AS entity_id,
        a.endpoint || ' (' || a.total_tokens || ' tokens)' AS details,
        a.created_at AS timestamp
      FROM ai_usage a
      WHERE a.user_id = ${userId}
      ORDER BY timestamp DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const totalCount = await sql`
      SELECT
        (SELECT COUNT(*) FROM budgets WHERE user_id = ${userId}) +
        (SELECT COUNT(*) FROM items i JOIN budgets b ON i.budget_id = b.id WHERE b.user_id = ${userId}) +
        (SELECT COUNT(*) FROM ai_usage WHERE user_id = ${userId}) AS total
    `;

    return c.json({
      activities: activities.map(a => ({
        type: a.type,
        entityId: a.entity_id,
        details: a.details,
        timestamp: a.timestamp,
      })),
      pagination: {
        page,
        limit,
        total: parseInt(totalCount[0].total),
        totalPages: Math.ceil(parseInt(totalCount[0].total) / limit),
      },
    });
  } catch (error) {
    console.error('User activity error:', error);
    return c.json({ error: 'Failed to fetch user activity' }, 500);
  }
});

/**
 * GET /api/admin/users/stats
 * Get aggregated user statistics
 */
app.get('/stats', async (c) => {
  try {
    const timeRange = c.req.query('range') || '30d';
    const interval = getTimeInterval(timeRange);

    const stats = await sql`
      WITH user_cohorts AS (
        SELECT
          date_trunc('month', created_at) AS cohort_month,
          COUNT(*) AS cohort_size
        FROM users
        WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
        GROUP BY cohort_month
      ),
      retention AS (
        SELECT
          date_trunc('month', u.created_at) AS cohort_month,
          COUNT(DISTINCT CASE WHEN u.last_login >= u.created_at + INTERVAL '30 days' THEN u.id END) AS retained_30d,
          COUNT(DISTINCT u.id) AS total
        FROM users u
        WHERE u.created_at >= CURRENT_DATE - INTERVAL ${interval}
        GROUP BY cohort_month
      )
      SELECT
        c.cohort_month,
        c.cohort_size,
        COALESCE(r.retained_30d, 0) AS retained_30d,
        CASE
          WHEN c.cohort_size > 0
          THEN (r.retained_30d::FLOAT / c.cohort_size * 100)
          ELSE 0
        END AS retention_rate
      FROM user_cohorts c
      LEFT JOIN retention r ON c.cohort_month = r.cohort_month
      ORDER BY c.cohort_month DESC
    `;

    const growthStats = await sql`
      SELECT
        date_trunc('day', created_at) AS date,
        COUNT(*) AS new_users,
        SUM(COUNT(*)) OVER (ORDER BY date_trunc('day', created_at)) AS cumulative_users
      FROM users
      WHERE created_at >= CURRENT_DATE - INTERVAL ${interval}
      GROUP BY date
      ORDER BY date DESC
    `;

    return c.json({
      cohorts: stats.map(s => ({
        month: s.cohort_month,
        size: parseInt(s.cohort_size),
        retained30d: parseInt(s.retained_30d),
        retentionRate: parseFloat(s.retention_rate),
      })),
      growth: growthStats.map(g => ({
        date: g.date,
        newUsers: parseInt(g.new_users),
        cumulativeUsers: parseInt(g.cumulative_users),
      })),
    });
  } catch (error) {
    console.error('User stats error:', error);
    return c.json({ error: 'Failed to fetch user statistics' }, 500);
  }
});

// Helper function to get time interval
function getTimeInterval(range: string): string {
  switch (range) {
    case '7d': return '7 days';
    case '30d': return '30 days';
    case '90d': return '90 days';
    case '1y': return '1 year';
    default: return '30 days';
  }
}

export default app;