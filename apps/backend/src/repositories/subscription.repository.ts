import { subscriptionQueries } from '../db/query-helpers';

export interface Subscription {
  id: string;
  userId: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  status: string;
  tier: string;
  source?: string;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  cancelAt?: Date;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: Date;
  trialStart?: Date;
  trialEnd?: Date;
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
  manualPremiumSetAt?: Date;
  manualPremiumSetBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

interface SubscriptionData {
  user_id?: string;
  userId?: string;
  stripe_customer_id?: string;
  stripeCustomerId?: string;
  stripe_subscription_id?: string;
  stripeSubscriptionId?: string;
  status?: string;
  tier?: string;
  source?: string;
  current_period_start?: Date;
  currentPeriodStart?: Date;
  current_period_end?: Date;
  currentPeriodEnd?: Date;
  cancel_at?: Date;
  cancelAt?: Date;
  cancel_at_period_end?: boolean;
  cancelAtPeriodEnd?: boolean;
  canceled_at?: Date;
  canceledAt?: Date;
  trial_start?: Date;
  trialStart?: Date;
  trial_end?: Date;
  trialEnd?: Date;
  email?: string;
}

export class SubscriptionRepository {
  async findByUserId(userId: string): Promise<Subscription | null> {
    const subscription = await subscriptionQueries.findByUserId(userId);
    return subscription ? this.transformToFrontend(subscription) : null;
  }

  async upsert(data: SubscriptionData): Promise<Subscription | null> {
    const dbData = {
      user_id: (data.user_id || data.userId) as string,
      stripe_customer_id: data.stripe_customer_id || data.stripeCustomerId,
      stripe_subscription_id: data.stripe_subscription_id || data.stripeSubscriptionId,
      status: data.status,
      tier: data.tier,
      source: data.source,
      current_period_start: data.current_period_start || data.currentPeriodStart,
      current_period_end: data.current_period_end || data.currentPeriodEnd,
      cancel_at: data.cancel_at || data.cancelAt,
      canceled_at: data.canceled_at || data.canceledAt,
      trial_start: data.trial_start || data.trialStart,
      trial_end: data.trial_end || data.trialEnd,
    };

    const subscription = await subscriptionQueries.upsert(dbData);
    return this.transformToFrontend(subscription);
  }

  async updateStripeInfo(
    userId: string,
    stripeCustomerId: string,
    stripeSubscriptionId: string,
    status: string,
    tier: string
  ): Promise<void> {
    await this.upsert({
      user_id: userId,
      stripe_customer_id: stripeCustomerId,
      stripe_subscription_id: stripeSubscriptionId,
      status: status,
      tier: tier,
    });
  }

  async findOrCreateForUser(userId: string) {
    const existing = await this.findByUserId(userId);
    if (existing) return existing;

    return this.upsert({
      user_id: userId,
      status: 'free',
      tier: 'free',
      stripe_customer_id: undefined,
      stripe_subscription_id: undefined,
      source: undefined,
      current_period_start: undefined,
      current_period_end: undefined,
      cancel_at: undefined,
      canceled_at: undefined,
      trial_start: undefined,
      trial_end: undefined,
    });
  }

  private transformToFrontend(subscription: Record<string, unknown> | null): Subscription | null {
    if (!subscription) return null;

    return {
      id: subscription.id as string,
      userId: subscription.user_id as string,
      stripeCustomerId: subscription.stripe_customer_id as string,
      stripeSubscriptionId: subscription.stripe_subscription_id as string,
      status: subscription.status as string,
      tier: subscription.tier as string,
      source: subscription.source as string | undefined,
      currentPeriodStart: subscription.current_period_start as Date | undefined,
      currentPeriodEnd: subscription.current_period_end as Date | undefined,
      cancelAt: subscription.cancel_at as Date | undefined,
      cancelAtPeriodEnd: subscription.cancel_at_period_end as boolean | undefined,
      canceledAt: subscription.canceled_at as Date | undefined,
      trialStart: subscription.trial_start as Date | undefined,
      trialEnd: subscription.trial_end as Date | undefined,
      manualPremiumOverride: subscription.manual_premium_override as boolean | undefined,
      manualPremiumReason: subscription.manual_premium_reason as string | undefined,
      manualPremiumSetAt: subscription.manual_premium_set_at as Date | undefined,
      manualPremiumSetBy: subscription.manual_premium_set_by as string | undefined,
      createdAt: subscription.created_at as Date,
      updatedAt: subscription.updated_at as Date,
    };
  }
}

// Export singleton instance
export const subscriptionRepository = new SubscriptionRepository();