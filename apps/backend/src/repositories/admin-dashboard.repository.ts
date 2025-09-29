/**
 * Admin Dashboard Repository
 *
 * Provides aggregated metrics and statistics for the admin dashboard
 */

import { BaseRepository } from './base.repository';
import type { RepositoryOptions } from './base.repository';

export interface DashboardMetrics {
  users: {
    total: number;
    active30d: number;
    newThisMonth: number;
  };
  aiUsage: {
    monthlyTokens: number;
    monthlyCostCents: number;
    dailyAvgCostCents: number;
  };
  system: {
    errorCount24h: number;
    avgResponseTimeMs: number;
    uptime: number;
  };
  feedback: {
    newCount: number;
    avgSentiment: number;
    unresolvedCount: number;
  };
  marketIntelligence: {
    newInsightsWeek: number;
    trendingTopics: number;
    criticalInsights: number;
  };
  subscriptions: {
    active: number;
    monthlyRevenueCents: number;
    churnCount: number;
  };
  recentActivity: {
    type: string;
    count: number;
    latestAt: Date;
  }[];
}

export interface UserStats {
  dailyStats: {
    date: string;
    newUsers: number;
    activeUsers: number;
  }[];
}

export interface SystemHealth {
  endpoints: {
    endpoint: string;
    avgResponseTime: number;
    errorRate: number;
    requestCount: number;
  }[];
}

export class AdminDashboardRepository extends BaseRepository<DashboardMetrics> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Get main dashboard overview metrics
   */
  async getOverview(): Promise<DashboardMetrics> {
    // Get user metrics
    const userMetrics = await this.sqlClient<{
      total_users: string;
      active_users_30d: string;
      new_users_this_month: string;
    }[]>`
      SELECT
        COUNT(*)::TEXT AS total_users,
        COUNT(CASE WHEN last_login >= CURRENT_DATE - INTERVAL '30 days' THEN 1 END)::TEXT AS active_users_30d,
        COUNT(CASE WHEN created_at >= date_trunc('month', CURRENT_DATE) THEN 1 END)::TEXT AS new_users_this_month
      FROM users
    `;

    // Get AI usage and cost metrics
    const aiMetrics = await this.sqlClient<{
      monthly_tokens: string;
      monthly_cost_cents: string;
      daily_avg_cost_cents: string;
    }[]>`
      SELECT
        COALESCE(SUM(total_tokens), 0)::TEXT AS monthly_tokens,
        COALESCE(SUM(total_cost_cents), 0)::TEXT AS monthly_cost_cents,
        COALESCE(SUM(total_cost_cents) / NULLIF(DATE_PART('day', CURRENT_DATE), 0), 0)::TEXT AS daily_avg_cost_cents
      FROM ai_usage
      WHERE created_at >= date_trunc('month', CURRENT_DATE)
    `;

    // Get system health metrics
    const systemHealth = await this.sqlClient<{
      error_count_24h: string;
      avg_response_time_ms: string;
    }[]>`
      SELECT
        COUNT(CASE WHEN error IS NOT NULL THEN 1 END)::TEXT AS error_count_24h,
        COALESCE(AVG(response_time_ms), 0)::TEXT AS avg_response_time_ms
      FROM ai_usage
      WHERE created_at >= CURRENT_DATE - INTERVAL '24 hours'
    `;

    // Get feedback metrics (only if feedback table exists)
    let feedbackMetrics = { new_feedback_count: '0', avg_sentiment: '0', unresolved_count: '0' };
    try {
      const feedbackResult = await this.sqlClient<{
        new_feedback_count: string;
        avg_sentiment: string;
        unresolved_count: string;
      }[]>`
        SELECT
          COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END)::TEXT AS new_feedback_count,
          COALESCE(AVG(ai_sentiment), 0)::TEXT AS avg_sentiment,
          COUNT(CASE WHEN processed_at IS NULL THEN 1 END)::TEXT AS unresolved_count
        FROM feedback
      `;
      if (feedbackResult.length > 0) {
        feedbackMetrics = feedbackResult[0];
      }
    } catch {
      console.log('Feedback table not yet created');
    }

    // Get market intelligence metrics (placeholder for now)
    const marketIntelligence = {
      newInsightsWeek: 0,
      trendingTopics: 0,
      criticalInsights: 0
    };

    // Get subscription metrics
    const subscriptionMetrics = await this.sqlClient<{
      active_subscriptions: string;
      monthly_revenue_cents: string;
      churn_count: string;
    }[]>`
      SELECT
        COUNT(CASE WHEN status = 'active' THEN 1 END)::TEXT AS active_subscriptions,
        COALESCE(SUM(CASE WHEN status = 'active' THEN price_cents ELSE 0 END), 0)::TEXT AS monthly_revenue_cents,
        COUNT(CASE WHEN status = 'canceled' AND canceled_at >= date_trunc('month', CURRENT_DATE) THEN 1 END)::TEXT AS churn_count
      FROM subscriptions
    `;

    // Get recent activity
    const recentActivity = await this.sqlClient<{
      activity_type: string;
      count: string;
      latest_at: Date;
    }[]>`
      WITH recent_activities AS (
        SELECT 'new_users' AS activity_type, COUNT(*)::TEXT AS count, MAX(created_at) AS latest_at
        FROM users WHERE created_at >= CURRENT_DATE - INTERVAL '24 hours'
        UNION ALL
        SELECT 'ai_calls' AS activity_type, COUNT(*)::TEXT AS count, MAX(created_at) AS latest_at
        FROM ai_usage WHERE created_at >= CURRENT_DATE - INTERVAL '24 hours'
      )
      SELECT * FROM recent_activities WHERE count::INTEGER > 0
      ORDER BY latest_at DESC
      LIMIT 10
    `;

    return {
      users: {
        total: parseInt(userMetrics[0]?.total_users || '0'),
        active30d: parseInt(userMetrics[0]?.active_users_30d || '0'),
        newThisMonth: parseInt(userMetrics[0]?.new_users_this_month || '0'),
      },
      aiUsage: {
        monthlyTokens: parseInt(aiMetrics[0]?.monthly_tokens || '0'),
        monthlyCostCents: parseInt(aiMetrics[0]?.monthly_cost_cents || '0'),
        dailyAvgCostCents: parseInt(aiMetrics[0]?.daily_avg_cost_cents || '0'),
      },
      system: {
        errorCount24h: parseInt(systemHealth[0]?.error_count_24h || '0'),
        avgResponseTimeMs: parseFloat(systemHealth[0]?.avg_response_time_ms || '0'),
        uptime: 99.9, // TODO: Calculate from monitoring data
      },
      feedback: {
        newCount: parseInt(feedbackMetrics.new_feedback_count),
        avgSentiment: parseFloat(feedbackMetrics.avg_sentiment),
        unresolvedCount: parseInt(feedbackMetrics.unresolved_count),
      },
      marketIntelligence,
      subscriptions: {
        active: parseInt(subscriptionMetrics[0]?.active_subscriptions || '0'),
        monthlyRevenueCents: parseInt(subscriptionMetrics[0]?.monthly_revenue_cents || '0'),
        churnCount: parseInt(subscriptionMetrics[0]?.churn_count || '0'),
      },
      recentActivity: recentActivity.map(a => ({
        type: a.activity_type,
        count: parseInt(a.count),
        latestAt: a.latest_at,
      })),
    };
  }

  /**
   * Get detailed user statistics
   */
  async getUserStats(): Promise<UserStats> {
    const stats = await this.sqlClient<{
      period: string;
      new_users: string;
      active_users: string;
    }[]>`
      WITH periods AS (
        SELECT
          date_trunc('day', generate_series(
            CURRENT_DATE - INTERVAL '30 days',
            CURRENT_DATE,
            '1 day'::interval
          )) AS period
      )
      SELECT
        p.period::DATE::TEXT AS period,
        COUNT(DISTINCT u.id) FILTER (WHERE DATE(u.created_at) = p.period) AS new_users,
        COUNT(DISTINCT u.id) FILTER (WHERE DATE(u.last_login) = p.period) AS active_users
      FROM periods p
      LEFT JOIN users u ON DATE(u.created_at) = p.period OR DATE(u.last_login) = p.period
      GROUP BY p.period
      ORDER BY p.period DESC
    `;

    return {
      dailyStats: stats.map(s => ({
        date: s.period,
        newUsers: parseInt(s.new_users),
        activeUsers: parseInt(s.active_users),
      })),
    };
  }

  /**
   * Get system health metrics
   */
  async getSystemHealth(): Promise<SystemHealth> {
    const health = await this.sqlClient<{
      endpoint: string;
      avg_response_time: string;
      error_rate: string;
      request_count: string;
    }[]>`
      SELECT
        endpoint,
        AVG(response_time_ms)::TEXT AS avg_response_time,
        (COUNT(CASE WHEN error IS NOT NULL THEN 1 END)::FLOAT / COUNT(*)::FLOAT * 100)::TEXT AS error_rate,
        COUNT(*)::TEXT AS request_count
      FROM ai_usage
      WHERE created_at >= CURRENT_DATE - INTERVAL '24 hours'
      GROUP BY endpoint
      ORDER BY COUNT(*) DESC
      LIMIT 10
    `;

    return {
      endpoints: health.map(h => ({
        endpoint: h.endpoint,
        avgResponseTime: parseFloat(h.avg_response_time),
        errorRate: parseFloat(h.error_rate),
        requestCount: parseInt(h.request_count),
      })),
    };
  }
}