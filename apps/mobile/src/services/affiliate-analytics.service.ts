/**
 * Affiliate Analytics Service
 *
 * Tracks user interactions with affiliate offers for data-driven optimization.
 * Single Responsibility: Event tracking and session management for offers.
 */

import { trackAnalyticsEvent, type OfferResult } from '../api/offers.api';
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
  // Track when offer is shown to user
  static async trackOfferShown(
    offer: OfferResult,
    position: number,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: offer.id,
        eventType: 'offer_shown',
        context: {
          confidence: offer.confidence,
          commission: offer.commission,
          dataPoints: offer.dataPoints,
          position,
          reason: offer.reason,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track offer shown:', error);
      // Don't throw - analytics failures shouldn't break UX
    }
  }

  // Track when user clicks affiliate link
  static async trackOfferClicked(
    offer: OfferResult,
    position: number,
    viewDuration: number,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: offer.id,
        eventType: 'offer_clicked',
        context: {
          confidence: offer.confidence,
          commission: offer.commission,
          position,
          viewDuration,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track offer clicked:', error);
    }
  }

  // Track when user dismisses offer
  static async trackOfferDismissed(
    offer: OfferResult,
    dismissalReason:
      | 'not_interested'
      | 'already_have'
      | 'too_expensive'
      | 'other',
    position: number,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: offer.id,
        eventType: 'offer_dismissed',
        context: {
          dismissalReason,
          confidence: offer.confidence,
          commission: offer.commission,
          position,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track offer dismissed:', error);
    }
  }

  // Track conversion (manual - when affiliate network confirms)
  static async trackConversion(
    affiliateId: string,
    conversionValue: number,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId,
        eventType: 'conversion_reported',
        context: {
          conversionValue,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track conversion:', error);
    }
  }

  // Batch track multiple offers shown (for list views)
  static async trackOffersShown(offers: OfferResult[]): Promise<void> {
    const trackingPromises = offers.map((offer, index) =>
      this.trackOfferShown(offer, index),
    );

    await Promise.allSettled(trackingPromises);
  }

  // Track Amazon product click
  static async trackAmazonProductClick(
    budgetId: string,
    asin: string,
    matchedCategory: string,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: `amazon:${asin}`, // Use prefix to distinguish from regular affiliates
        eventType: 'offer_clicked',
        context: {
          source: 'amazon_product',
          asin,
          matchedCategory,
          budgetId,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track Amazon product click:', error);
      // Don't throw - analytics failures shouldn't break UX
    }
  }

  // Track Amazon category click
  static async trackAmazonCategoryClick(
    budgetId: string,
    categoryName: string,
    matchedCategory: string,
  ): Promise<void> {
    try {
      await trackAnalyticsEvent({
        affiliateId: `amazon-category:${categoryName}`,
        eventType: 'offer_clicked',
        context: {
          source: 'amazon_category',
          categoryName,
          matchedCategory,
          budgetId,
          timestamp: new Date().toISOString(),
        },
        sessionId: sessionManager.getSessionId(),
      });
    } catch (error) {
      console.error('Failed to track Amazon category click:', error);
      // Don't throw - analytics failures shouldn't break UX
    }
  }

  // Reset session (e.g., when user logs out)
  static resetSession(): void {
    sessionManager.resetSession();
  }
}

// Export singleton
export const affiliateAnalytics = AffiliateAnalyticsService;
