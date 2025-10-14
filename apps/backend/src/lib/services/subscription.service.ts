/**
 * Subscription Service
 *
 * Manages user subscription status and tier verification using PostgreSQL.
 * ALL routes are PREMIUM by default unless explicitly marked as free.
 */

import { subscriptionRepository } from '../../repositories/subscription.repository';

export type SubscriptionTier = 'free' | 'premium';

export interface UserSubscription {
  userId: string;
  tier: SubscriptionTier;
  status: 'active' | 'canceled' | 'expired' | 'trial';
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
  manualPremiumSetAt?: Date;
  manualPremiumSetBy?: string;
}

class SubscriptionService {
  /**
   * Get user's subscription status
   * Returns free tier if no subscription found
   */
  async getUserSubscription(userId: string): Promise<UserSubscription> {
    // Development bypass for testing premium features
    if (
      process.env.DEV_BYPASS_SUBSCRIPTION === 'true' &&
      process.env.NODE_ENV !== 'production'
    ) {
      return {
        userId,
        tier: 'premium',
        status: 'active',
      };
    }

    try {
      // Get subscription from PostgreSQL
      const subscription = await subscriptionRepository.findByUserId(userId);

      if (!subscription) {
        return {
          userId,
          tier: 'free',
          status: 'active',
        };
      }

      // Map from database to service format
      // If manual premium override is set, tier should be premium
      const tier =
        subscription.manualPremiumOverride === true
          ? 'premium'
          : ((subscription.tier || 'free') as SubscriptionTier);

      return {
        userId,
        tier,
        status: this.mapStatus(subscription.status),
        manualPremiumOverride: subscription.manualPremiumOverride,
        manualPremiumReason: subscription.manualPremiumReason,
        manualPremiumSetAt: subscription.manualPremiumSetAt,
        manualPremiumSetBy: subscription.manualPremiumSetBy,
      };
    } catch (error) {
      console.error(
        '[SubscriptionService] Error fetching subscription:',
        error,
      );
      return {
        userId,
        tier: 'free',
        status: 'active',
      };
    }
  }

  /**
   * Map subscription status from database to service format
   */
  private mapStatus(
    status?: string,
  ): 'active' | 'canceled' | 'expired' | 'trial' {
    switch (status) {
      case 'active':
      case 'trialing':
        return 'active';
      case 'canceled':
      case 'incomplete_expired':
        return 'canceled';
      case 'past_due':
      case 'unpaid':
        return 'expired';
      default:
        return 'expired';
    }
  }

  /**
   * Check if user has premium access
   * Priority: manualPremiumOverride > Stripe subscription
   */
  async getSubscriptionStatus(userId: string): Promise<{
    isPremium: boolean;
    tier: SubscriptionTier;
  }> {
    const subscription = await this.getUserSubscription(userId);

    // Manual premium override takes precedence over Stripe subscription status
    const isPremium =
      subscription.manualPremiumOverride === true ||
      (subscription.tier !== 'free' && subscription.status === 'active');

    return {
      isPremium,
      tier: subscription.tier,
    };
  }
}

export const subscriptionService = new SubscriptionService();
