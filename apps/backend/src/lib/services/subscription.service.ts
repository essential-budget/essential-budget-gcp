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
  /** When the subscription row was first created (Paddle activation). */
  createdAt?: Date;
}

/**
 * Earliest point the user became premium, for time-boxed entitlements like
 * the receipt backfill boost (first 60 days of premium, Plan 3 B-4). Uses
 * the earliest of the Paddle subscription creation and a manual override
 * grant; null when neither is known (caller treats null as "no boost").
 */
export function derivePremiumSince(
  subscription: UserSubscription,
): Date | null {
  const candidates = [
    subscription.createdAt,
    subscription.manualPremiumSetAt,
  ].filter((d): d is Date => d instanceof Date);
  if (candidates.length === 0) return null;
  return candidates.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b));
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
        createdAt: subscription.createdAt ?? undefined,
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
    /** Earliest premium activation; powers the receipt backfill boost. */
    premiumSince: Date | null;
  }> {
    const subscription = await this.getUserSubscription(userId);
    const premiumSince = derivePremiumSince(subscription);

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
          premiumSince: null,
        };
      }
      // Still in paid period - user retains premium
      return {
        isPremium: subscription.tier !== 'free',
        tier: subscription.tier,
        premiumSince,
      };
    }

    // Manual premium override takes precedence over Paddle subscription status
    const isPremium =
      subscription.manualPremiumOverride === true ||
      (subscription.tier !== 'free' && subscription.status === 'active');

    return {
      isPremium,
      tier: subscription.tier,
      premiumSince: isPremium ? premiumSince : null,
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
