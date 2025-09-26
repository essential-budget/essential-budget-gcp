/**
 * Subscription Service
 *
 * Manages user subscription status and tier verification using PostgreSQL.
 * ALL routes are PREMIUM by default unless explicitly marked as free.
 */

import { subscriptionRepository } from '../../repositories/subscription.repository';
import { userRepository } from '../../repositories/user.repository';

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
      // Get subscription from PostgreSQL
      const subscription = await subscriptionRepository.findByUserId(userId);

      if (!subscription) {
        return this.getFreeTierSubscription(userId);
      }

      // Map from database to service format
      return {
        userId,
        tier: (subscription.tier || 'free') as SubscriptionTier,
        status: this.mapStatus(subscription.status),
        startDate: new Date(subscription.currentPeriodStart || Date.now()),
        endDate: subscription.currentPeriodEnd ? new Date(subscription.currentPeriodEnd) : undefined,
        trialEndDate: subscription.trialEnd ? new Date(subscription.trialEnd) : undefined,
        features: this.getFeaturesForTier((subscription.tier || 'free') as SubscriptionTier),
        stripeCustomerId: subscription.stripeCustomerId,
        stripeSubscriptionId: subscription.stripeSubscriptionId,
      };
    } catch (error) {
      console.error('Error fetching subscription:', error);
      return this.getFreeTierSubscription(userId);
    }
  }

  /**
   * Map subscription status from database to service format
   */
  private mapStatus(status?: string): 'active' | 'canceled' | 'expired' | 'trial' {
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
   */
  async getSubscriptionStatus(userId: string): Promise<{
    isPremium: boolean;
    tier: SubscriptionTier;
    features: string[];
  }> {
    const subscription = await this.getUserSubscription(userId);

    return {
      isPremium: subscription.tier !== 'free' && subscription.status === 'active',
      tier: subscription.tier,
      features: subscription.features,
    };
  }

  /**
   * Update user's subscription (called from Stripe webhook)
   */
  async updateSubscription(
    userId: string,
    stripeCustomerId: string,
    stripeSubscriptionId: string,
    status: string,
    tier: SubscriptionTier
  ): Promise<void> {
    try {
      // Ensure user exists in PostgreSQL
      const user = await userRepository.findByFirebaseUid(userId);
      if (!user) {
        console.error(`User ${userId} not found when updating subscription`);
        return;
      }

      // Update subscription in PostgreSQL
      await subscriptionRepository.updateStripeInfo(
        user.id,
        stripeCustomerId,
        stripeSubscriptionId,
        status,
        tier
      );

      console.log(`Updated subscription for user ${userId}: ${tier} (${status})`);
    } catch (error) {
      console.error('Error updating subscription:', error);
      throw error;
    }
  }

  /**
   * Cancel user's subscription
   */
  async cancelSubscription(userId: string): Promise<void> {
    try {
      const user = await userRepository.findByFirebaseUid(userId);
      if (!user) {
        throw new Error('User not found');
      }

      const subscription = await subscriptionRepository.findByUserId(user.id);
      if (!subscription) {
        throw new Error('No subscription found');
      }

      // Update status to canceled
      await subscriptionRepository.upsert({
        user_id: user.id,
        status: 'canceled',
        canceledAt: new Date(),
      });

      console.log(`Canceled subscription for user ${userId}`);
    } catch (error) {
      console.error('Error canceling subscription:', error);
      throw error;
    }
  }

  /**
   * Get features for a tier
   */
  private getFeaturesForTier(tier: SubscriptionTier): string[] {
    switch (tier) {
      case 'premium':
        return this.getPremiumFeatures();
      case 'pro':
        return [...this.getPremiumFeatures(), 'advanced-analytics', 'priority-support'];
      case 'enterprise':
        return [...this.getPremiumFeatures(), 'advanced-analytics', 'priority-support', 'custom-integrations'];
      default:
        return this.getFreeFeatures();
    }
  }

  /**
   * Get free tier features
   */
  private getFreeFeatures(): string[] {
    return [
      'budget-tracking',
      'basic-reports',
      '3-budgets-max',
    ];
  }

  /**
   * Get premium tier features
   */
  private getPremiumFeatures(): string[] {
    return [
      'budget-tracking',
      'unlimited-budgets',
      'advanced-reports',
      'ai-insights',
      'receipt-scanning',
      'bank-sync',
      'export-data',
      'priority-support',
    ];
  }

  /**
   * Get free tier subscription object
   */
  private getFreeTierSubscription(userId: string): UserSubscription {
    return {
      userId,
      tier: 'free',
      status: 'active',
      startDate: new Date(),
      features: this.getFreeFeatures(),
    };
  }
}

export const subscriptionService = new SubscriptionService();