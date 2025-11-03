/**
 * Affiliate Analytics Service
 *
 * Tracks user interactions with affiliate opportunities for data-driven optimization.
 * Single Responsibility: Event tracking and session management for opportunities.
 */

import { trackAnalyticsEvent, type OpportunityResult } from '../api/opportunities.api';
import { v4 as uuidv4 } from 'uuid';

// ====================================================================
// SESSION MANAGEMENT
// ====================================================================

class SessionManager {
  private sessionId: string | null = null;
  private sessionStartTime: number = 0;

  getSessionId(): string {
    // Create new session if doesn't exist or older than 30 minutes
    const now = Date.now();
    if (!this.sessionId || now - this.sessionStartTime > 30 * 60 * 1000) {
      this.sessionId = uuidv4();
      this.sessionStartTime = now;
    }
    return this.sessionId;
  }

  resetSession(): void {
    this.sessionId = null;
    this.sessionStartTime = 0;
  }
}

const sessionManager = new SessionManager();

// ====================================================================
// TRACKING SERVICE
// ====================================================================

export class AffiliateAnalyticsService {
  // Track when opportunity is shown to user
  static async trackOpportunityShown(
    opportunity: OpportunityResult,
    position: number
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: opportunity.id,
        eventType: 'opportunity_shown',
        context: {
          confidence: opportunity.confidence,
          commission: opportunity.commission,
          dataPoints: opportunity.dataPoints,
          position,
          reason: opportunity.reason,
          timestamp: new Date().toISOString()
        },
        sessionId: sessionManager.getSessionId()
      });
    } catch (error) {
      console.error('Failed to track opportunity shown:', error);
      // Don't throw - analytics failures shouldn't break UX
    }
  }

  // Track when user clicks affiliate link
  static async trackOpportunityClicked(
    opportunity: OpportunityResult,
    position: number,
    viewDuration: number
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: opportunity.id,
        eventType: 'opportunity_clicked',
        context: {
          confidence: opportunity.confidence,
          commission: opportunity.commission,
          position,
          viewDuration,
          timestamp: new Date().toISOString()
        },
        sessionId: sessionManager.getSessionId()
      });
    } catch (error) {
      console.error('Failed to track opportunity clicked:', error);
    }
  }

  // Track when user dismisses opportunity
  static async trackOpportunityDismissed(
    opportunity: OpportunityResult,
    dismissalReason: 'not_interested' | 'already_have' | 'too_expensive' | 'other',
    position: number
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: opportunity.id,
        eventType: 'opportunity_dismissed',
        context: {
          dismissalReason,
          confidence: opportunity.confidence,
          commission: opportunity.commission,
          position,
          timestamp: new Date().toISOString()
        },
        sessionId: sessionManager.getSessionId()
      });
    } catch (error) {
      console.error('Failed to track opportunity dismissed:', error);
    }
  }

  // Track conversion (manual - when affiliate network confirms)
  static async trackConversion(
    affiliateId: string,
    conversionValue: number
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId,
        eventType: 'conversion_reported',
        context: {
          conversionValue,
          timestamp: new Date().toISOString()
        },
        sessionId: sessionManager.getSessionId()
      });
    } catch (error) {
      console.error('Failed to track conversion:', error);
    }
  }

  // Batch track multiple opportunities shown (for list views)
  static async trackOpportunitiesShown(
    opportunities: OpportunityResult[]
  ): Promise<void> {
    const trackingPromises = opportunities.map((opportunity, index) =>
      this.trackOpportunityShown(opportunity, index)
    );

    await Promise.allSettled(trackingPromises);
  }

  // Reset session (e.g., when user logs out)
  static resetSession(): void {
    sessionManager.resetSession();
  }
}

// Export singleton
export const affiliateAnalytics = AffiliateAnalyticsService;
