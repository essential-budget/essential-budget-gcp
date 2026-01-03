/**
 * Affiliate Analytics Repository
 *
 * Handles database operations for affiliate analytics tracking and reporting.
 * Single Responsibility: CRUD operations for affiliate_analytics table and analytics views.
 */

import { BaseRepository } from './base.repository';

export interface AnalyticsEvent {
  userId: string;
  affiliateId: string;
  eventType:
    | 'offer_shown'
    | 'offer_clicked'
    | 'offer_dismissed'
    | 'conversion_reported';
  context: Record<string, unknown>;
  sessionId: string | null;
  correlationId: string | null;
}

export interface AffiliatePerformance {
  affiliate_id: string;
  name: string;
  category: string;
  commission_amount: number;
  tier: number;
  impressions: number;
  clicks: number;
  dismissals: number;
  conversions: number;
  ctr_percent: number;
  conversion_percent: number;
  avg_confidence: number;
  avg_position: number;
  avg_view_duration_seconds: number;
  estimated_revenue: number;
}

export interface TopPerformer {
  affiliate_id: string;
  name: string;
  category: string;
  ctr_percent: number;
  impressions: number;
  clicks: number;
  estimated_revenue: number;
}

export interface Underperformer {
  affiliate_id: string;
  name: string;
  category: string;
  ctr_percent: number;
  impressions: number;
  clicks: number;
  avg_confidence: number;
}

export interface UserEngagement {
  shown_count: number;
  click_count: number;
  unique_offers_seen: number;
  engagement_rate: number;
  engagement_segment: string;
}

export interface OverallStats {
  total_impressions: number;
  total_clicks: number;
  total_conversions: number;
  avg_ctr: number;
}

export class AffiliateAnalyticsRepository extends BaseRepository<unknown> {
  /**
   * Track an analytics event (impression, click, dismissal, conversion)
   */
  async trackEvent(event: AnalyticsEvent): Promise<void> {
    await this.sqlClient`
      INSERT INTO affiliate_analytics (
        user_id,
        affiliate_id,
        event_type,
        context,
        session_id,
        correlation_id
      ) VALUES (
        ${event.userId},
        ${event.affiliateId},
        ${event.eventType},
        ${this.sqlClient.json(event.context as never)},
        ${event.sessionId},
        ${event.correlationId}
      )
    `;
  }

  /**
   * Get performance metrics for all affiliates (last 30 days)
   * Returns top 50 by clicks
   */
  async getPerformanceMetrics(): Promise<AffiliatePerformance[]> {
    return await this.sqlClient<AffiliatePerformance[]>`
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
  }

  /**
   * Get top 5 performing affiliates by CTR (min 10 impressions)
   */
  async getTopPerformers(): Promise<TopPerformer[]> {
    return await this.sqlClient<TopPerformer[]>`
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
  }

  /**
   * Get bottom 5 performing affiliates by CTR (min 10 impressions)
   */
  async getUnderperformers(): Promise<Underperformer[]> {
    return await this.sqlClient<Underperformer[]>`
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
  }

  /**
   * Get engagement metrics for a specific user
   */
  async getUserEngagement(userId: string): Promise<UserEngagement | null> {
    const [result] = await this.sqlClient<UserEngagement[]>`
      SELECT
        shown_count,
        click_count,
        unique_offers_seen,
        engagement_rate,
        engagement_segment
      FROM v_user_engagement
      WHERE user_id = ${userId}
    `;

    return result || null;
  }

  /**
   * Get overall analytics stats (last 30 days)
   * row-security-ignore: Admin-only method for aggregate stats (no user filter by design)
   */
  async getOverallStats(): Promise<OverallStats> {
    // row-security-ignore: Aggregate stats for admin analytics, not user-specific
    const [stats] = await this.sqlClient<OverallStats[]>`
      SELECT
        COUNT(*) FILTER (WHERE event_type = 'offer_shown') as total_impressions,
        COUNT(*) FILTER (WHERE event_type = 'offer_clicked') as total_clicks,
        COUNT(*) FILTER (WHERE event_type = 'conversion_reported') as total_conversions,
        ROUND(
          (COUNT(*) FILTER (WHERE event_type = 'offer_clicked')::float /
           NULLIF(COUNT(*) FILTER (WHERE event_type = 'offer_shown'), 0) * 100)::numeric,
          2
        ) as avg_ctr
      FROM affiliate_analytics
      WHERE created_at > NOW() - INTERVAL '30 days'
    `;

    return (
      stats || {
        total_impressions: 0,
        total_clicks: 0,
        total_conversions: 0,
        avg_ctr: 0,
      }
    );
  }
}

/**
 * Factory function to create repository instance
 */
export function createAffiliateAnalyticsRepository(
  options?: import('./base.repository').RepositoryOptions,
): AffiliateAnalyticsRepository {
  return new AffiliateAnalyticsRepository(options);
}
