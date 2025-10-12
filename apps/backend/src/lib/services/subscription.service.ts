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
  manual_override?: boolean;
  manual_override_reason?: string;
  manual_override_set_at?: Date;
  manual_override_set_by?: string;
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
      // console.log(`[DEV] Subscription bypass enabled for user ${userId}`);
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
      return {
        userId,
        tier: (subscription.tier || 'free') as SubscriptionTier,
        status: this.mapStatus(subscription.status),
        manual_override: subscription.manualOverride,
        manual_override_reason: subscription.manualOverrideReason,
        manual_override_set_at: subscription.manualOverrideSetAt,
        manual_override_set_by: subscription.manualOverrideSetBy,
      };
    } catch (error) {
      console.error('Error fetching subscription:', error);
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
   * Priority: manual_override > Stripe subscription
   */
  async getSubscriptionStatus(userId: string): Promise<{
    isPremium: boolean;
    tier: SubscriptionTier;
  }> {
    const subscription = await this.getUserSubscription(userId);

    // Manual override takes precedence over Stripe subscription status
    const isPremium =
      subscription.manual_override === true ||
      (subscription.tier !== 'free' && subscription.status === 'active');

    return {
      isPremium,
      tier: subscription.tier,
    };
  }
}

export const subscriptionService = new SubscriptionService();
