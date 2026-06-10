/**
 * Onboarding Analytics Repository
 * Tracks user behavior events for onboarding optimization and retention analysis.
 */

import { BaseRepository, RepositoryOptions } from './base.repository';

export interface OnboardingEvent {
  eventType: string;
  eventCategory?: string;
  pagePath?: string;
  metadata?: Record<string, unknown>;
  sessionId?: string;
}

export class OnboardingAnalyticsRepository extends BaseRepository<unknown> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Track an onboarding event. Fire-and-forget pattern - errors are logged but don't throw.
   */
  async trackEvent(
    pgUserId: string,
    event: OnboardingEvent,
  ): Promise<string | null> {
    try {
      const result = await this.sqlClient`
        SELECT fn_track_onboarding_event(
          ${pgUserId}::uuid,
          ${event.eventType},
          ${event.eventCategory || 'onboarding'},
          ${event.pagePath || null},
          ${JSON.stringify(event.metadata || {})}::jsonb,
          ${event.sessionId || null},
          ${this.correlationId || null}
        ) as event_id
      `;
      return result[0]?.event_id || null;
    } catch (error) {
      // Fire-and-forget: log but don't throw
      console.error('[OnboardingAnalytics] Failed to track event:', error);
      return null;
    }
  }

  /**
   * Track multiple events in batch (uses Promise.allSettled for resilience)
   */
  async trackEvents(
    pgUserId: string,
    events: OnboardingEvent[],
  ): Promise<void> {
    await Promise.allSettled(
      events.map((event) => this.trackEvent(pgUserId, event)),
    );
  }

  /**
   * Get user's onboarding funnel progress
   */
  async getUserFunnelProgress(pgUserId: string): Promise<{
    completedSignup: boolean;
    completedWelcome: boolean;
    completedBudget: boolean;
    completedAccount: boolean;
    completedItem: boolean;
    completedPlanner: boolean;
    engagementDays: number;
    retentionStatus: string;
  } | null> {
    const result = await this.sqlClient`
      SELECT
        completed_signup,
        completed_welcome,
        completed_budget,
        completed_account,
        completed_item,
        completed_planner,
        engagement_days,
        retention_status
      FROM v_onboarding_funnel
      WHERE user_id = ${pgUserId}::uuid
    `;

    if (result.length === 0) {
      return null;
    }

    const row = result[0];
    return {
      completedSignup: row.completed_signup ?? false,
      completedWelcome: row.completed_welcome ?? false,
      completedBudget: row.completed_budget ?? false,
      completedAccount: row.completed_account ?? false,
      completedItem: row.completed_item ?? false,
      completedPlanner: row.completed_planner ?? false,
      engagementDays: row.engagement_days ?? 0,
      retentionStatus: row.retention_status ?? 'new',
    };
  }

  /**
   * Get recent events for a user (for debugging/support)
   */
  async getUserRecentEvents(
    pgUserId: string,
    limit: number = 20,
  ): Promise<
    Array<{
      id: string;
      eventType: string;
      eventCategory: string;
      pagePath: string | null;
      metadata: Record<string, unknown>;
      createdAt: Date;
    }>
  > {
    const result = await this.sqlClient`
      SELECT
        id,
        event_type,
        event_category,
        page_path,
        metadata,
        created_at
      FROM user_behavior_analytics
      WHERE user_id = ${pgUserId}::uuid
      ORDER BY created_at DESC
      LIMIT ${limit}
    `;

    return result.map((row: Record<string, unknown>) => ({
      id: row.id as string,
      eventType: row.event_type as string,
      eventCategory: row.event_category as string,
      pagePath: row.page_path as string | null,
      metadata: (row.metadata as Record<string, unknown>) || {},
      createdAt: row.created_at as Date,
    }));
  }
}

// Factory function for request isolation
export function createOnboardingAnalyticsRepository(
  options?: RepositoryOptions,
): OnboardingAnalyticsRepository {
  return new OnboardingAnalyticsRepository(options);
}
