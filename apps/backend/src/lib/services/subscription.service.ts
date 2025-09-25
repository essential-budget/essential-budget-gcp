/**
 * Subscription Service
 * 
 * Manages user subscription status and tier verification.
 * ALL routes are PREMIUM by default unless explicitly marked as free.
 */

import { adminDb } from '../firebase-admin';

export type SubscriptionTier = 'free' | 'premium' | 'pro' | 'enterprise';

export interface UserSubscription {
  userId: string;
  tier: SubscriptionTier;
  status: 'active' | 'canceled' | 'expired' | 'trial';
  startDate: Date;
  endDate?: Date;
  trialEndDate?: Date;
  features: string[];
  paymentMethod?: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
}

class SubscriptionService {
  /**
   * Get user's subscription status
   * Returns free tier if no subscription found
   */
  async getUserSubscription(userId: string): Promise<UserSubscription> {
    // Development bypass for testing premium features
    if (process.env.DEV_BYPASS_SUBSCRIPTION === 'true' && process.env.NODE_ENV !== 'production') {
      console.log(`[DEV] Subscription bypass enabled for user ${userId}`);
      return {
        userId,
        tier: 'premium',
        status: 'active',
        startDate: new Date(),
        features: this.getPremiumFeatures(),
      };
    }

    try {
      // Use 'subscriptions' collection directly
      const doc = await adminDb
        .collection('subscriptions')
        .doc(userId)
        .get();

      if (!doc.exists) {
        // No subscription = free tier with no features
        return this.getDefaultFreeSubscription(userId);
      }

      const data = doc.data()!;
      return {
        userId,
        tier: data.tier || 'free',
        status: data.status || 'expired',
        startDate: data.createdAt?.toDate() || data.startDate?.toDate() || new Date(),
        endDate: data.currentPeriodEnd?.toDate() || data.endDate?.toDate(),
        trialEndDate: data.trialEndDate?.toDate(),
        features: data.features || [],
        paymentMethod: data.paymentMethod,
        stripeCustomerId: data.stripeCustomerId,
        stripeSubscriptionId: data.subscriptionId || data.stripeSubscriptionId,
      };
    } catch (error) {
      console.error('Error fetching subscription:', error);
      // On error, return free tier for safety
      return this.getDefaultFreeSubscription(userId);
    }
  }

  /**
   * Check if user has active premium subscription
   * This is the primary check for all premium routes
   */
  async isPremiumUser(userId: string): Promise<boolean> {
    // Development bypass for testing premium features
    if (process.env.DEV_BYPASS_SUBSCRIPTION === 'true' && process.env.NODE_ENV !== 'production') {
      console.log(`[DEV] Subscription bypass enabled for user ${userId}`);
      return true;
    }

    const subscription = await this.getUserSubscription(userId);

    // Check if subscription is active and not free tier
    if (subscription.status !== 'active' && subscription.status !== 'trial') {
      return false;
    }

    // Check if tier is premium or higher
    if (subscription.tier === 'free') {
      return false;
    }

    // Check if subscription hasn't expired
    if (subscription.endDate && subscription.endDate < new Date()) {
      return false;
    }

    // Check if trial hasn't expired
    if (subscription.status === 'trial' && subscription.trialEndDate) {
      if (subscription.trialEndDate < new Date()) {
        return false;
      }
    }

    return true;
  }

  /**
   * Get subscription status for auth checks
   */
  async getSubscriptionStatus(userId: string): Promise<{
    isPremium: boolean;
    tier: SubscriptionTier;
  }> {
    try {
      // Check the subscriptions collection - the single source of truth
      const subscriptionDoc = await adminDb.collection('subscriptions').doc(userId).get();

      if (!subscriptionDoc.exists) {
        // No subscription document means free tier
        return {
          isPremium: false,
          tier: 'free'
        };
      }

      const data = subscriptionDoc.data()!;
      const tier = data.tier || 'free';
      const status = data.status || 'inactive';

      const isPremium = tier === 'premium' && status === 'active';

      return {
        isPremium,
        tier
      };
    } catch (error) {
      console.error('Error getting subscription status:', error);
      return {
        isPremium: false,
        tier: 'free'
      };
    }
  }

  /**
   * Check if user has access to a specific feature
   */
  async hasFeatureAccess(userId: string, feature: string): Promise<boolean> {
    // Development bypass for testing premium features
    if (process.env.DEV_BYPASS_SUBSCRIPTION === 'true' && process.env.NODE_ENV !== 'production') {
      return true;
    }

    const subscription = await this.getUserSubscription(userId);

    // Free tier has no features
    if (subscription.tier === 'free') {
      return false;
    }

    // Check if subscription is active
    if (subscription.status !== 'active' && subscription.status !== 'trial') {
      return false;
    }

    // Check feature list
    return subscription.features.includes(feature) ||
           subscription.features.includes('all');
  }

  /**
   * Get feature limits for user's tier
   */
  async getFeatureLimits(userId: string): Promise<Record<string, number>> {
    const subscription = await this.getUserSubscription(userId);
    
    const limits: Record<string, Record<string, number>> = {
      free: {
        receipts_per_month: 0,
        ai_requests_per_day: 0,
        grocery_lists: 0,
        ocr_scans_per_month: 0,
        smart_lists_per_month: 0,
        community_price_submissions: 0,
      },
      premium: {
        receipts_per_month: 100,
        ai_requests_per_day: 50,
        grocery_lists: 10,
        ocr_scans_per_month: 100,
        smart_lists_per_month: 20,
        community_price_submissions: 100,
      },
      pro: {
        receipts_per_month: 500,
        ai_requests_per_day: 200,
        grocery_lists: 50,
        ocr_scans_per_month: 500,
        smart_lists_per_month: 100,
        community_price_submissions: 500,
      },
      enterprise: {
        receipts_per_month: -1, // Unlimited
        ai_requests_per_day: -1,
        grocery_lists: -1,
        ocr_scans_per_month: -1,
        smart_lists_per_month: -1,
        community_price_submissions: -1,
      },
    };

    return limits[subscription.tier] || limits.free;
  }

  /**
   * Update subscription (admin only)
   */
  async updateSubscription(
    userId: string,
    updates: Partial<UserSubscription>
  ): Promise<void> {
    await adminDb
      .collection('subscriptions')
      .doc(userId)
      .set(
        {
          ...updates,
          updatedAt: new Date(),
        },
        { merge: true }
      );
  }

  /**
   * Start a trial subscription
   */
  async startTrial(userId: string, daysLength: number = 14): Promise<UserSubscription> {
    const trialEndDate = new Date();
    trialEndDate.setDate(trialEndDate.getDate() + daysLength);

    const subscription: Partial<UserSubscription> = {
      userId,
      tier: 'premium',
      status: 'trial',
      startDate: new Date(),
      trialEndDate,
      features: this.getPremiumFeatures(),
    };

    await this.updateSubscription(userId, subscription);
    return this.getUserSubscription(userId);
  }

  /**
   * Cancel subscription
   */
  async cancelSubscription(userId: string): Promise<void> {
    await this.updateSubscription(userId, {
      status: 'canceled',
      endDate: new Date(),
    });
  }

  /**
   * Get default free subscription object
   */
  private getDefaultFreeSubscription(userId: string): UserSubscription {
    return {
      userId,
      tier: 'free',
      status: 'active',
      startDate: new Date(),
      features: [], // No features for free tier
    };
  }

  /**
   * Get premium feature list
   */
  private getPremiumFeatures(): string[] {
    return [
      'receipt_scanning',
      'ocr_extraction',
      'ai_chat',
      'smart_grocery_lists',
      'receipt_search',
      'community_prices',
      'budget_insights',
      'export_data',
      'multi_device_sync',
    ];
  }

  /**
   * Check if a specific route requires subscription
   * ALL routes are premium by default
   */
  isRouteProtected(pathname: string): boolean {
    // These are the ONLY public routes
    const publicRoutes = [
      '/api/health',
      '/api/openapi.json',
    ];

    // These are free tier routes (require auth but not subscription)
    // Currently NONE - all authenticated routes are premium
    const freeTierRoutes: string[] = [];

    // Check if route is public
    if (publicRoutes.some(route => pathname.startsWith(route))) {
      return false;
    }

    // Check if route is free tier
    if (freeTierRoutes.some(route => pathname.startsWith(route))) {
      return false;
    }

    // ALL other routes are premium by default
    return true;
  }
}

// Export singleton instance
export const subscriptionService = new SubscriptionService();