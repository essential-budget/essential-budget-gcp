/**
 * Subscription Service
 *
 * Manages user subscription status and tier verification using PostgreSQL.
 * ALL routes are PREMIUM by default unless explicitly marked as free.
 */

import {
  createSubscriptionRepository,
  type SubscriptionRepository,
} from '../../repositories/subscription.repository';
import type { RepositoryOptions } from '../../repositories/base.repository';

export type SubscriptionTier = 'free' | 'premium';

export interface UserSubscription {
  userId: string;
  tier: SubscriptionTier;
  status: 'active' | 'canceled' | 'expired' | 'trial';
  currentPeriodEnd?: Date;
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
  manualPremiumSetAt?: Date;
  manualPremiumSetBy?: string;
}

class SubscriptionService {
  private repository: SubscriptionRepository;

  constructor(repository?: SubscriptionRepository) {
    this.repository = repository || createSubscriptionRepository();
  }

  /**
   * Get user's subscription status
   * Returns free tier if no subscription found
   */
  async getUserSubscription(userId: string): Promise<UserSubscription> {
    try {
      // Get subscription from PostgreSQL
      const subscription = await this.repository.findByUserId(userId);

      console.log('[SubscriptionService] getUserSubscription raw from DB:', {
        userId,
        hasSubscription: !!subscription,
        dbStatus: subscription?.status,
        dbTier: subscription?.tier,
        manualOverride: subscription?.manualPremiumOverride,
      });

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
        currentPeriodEnd: subscription.currentPeriodEnd,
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
    status?: string | null,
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
   * Premium requires: active status AND premium tier (or manual override)
   * Canceled status = not premium, regardless of tier or override
   */
  async getSubscriptionStatus(userId: string): Promise<{
    isPremium: boolean;
    tier: SubscriptionTier;
  }> {
    const subscription = await this.getUserSubscription(userId);

    // Canceled subscription: still premium if within paid period
    // Date comparison is timezone-safe: Paddle sends UTC ISO 8601, DB stores timestamptz (UTC),
    // and JS Date objects compare their internal UTC timestamps
    if (subscription.status === 'canceled') {
      const stillInPaidPeriod =
        subscription.currentPeriodEnd &&
        subscription.currentPeriodEnd > new Date();

      if (!stillInPaidPeriod) {
        return {
          isPremium: false,
          tier: 'free',
        };
      }
      // Still in paid period - user retains premium
      return {
        isPremium: subscription.tier !== 'free',
        tier: subscription.tier,
      };
    }

    // Manual premium override takes precedence over Paddle subscription status
    const isPremium =
      subscription.manualPremiumOverride === true ||
      (subscription.tier !== 'free' && subscription.status === 'active');

    return {
      isPremium,
      tier: subscription.tier,
    };
  }
}

/**
 * Factory function to create SubscriptionService with proper repository context
 */
export function createSubscriptionService(
  options?: RepositoryOptions,
): SubscriptionService {
  const repository = createSubscriptionRepository(options);
  return new SubscriptionService(repository);
}
