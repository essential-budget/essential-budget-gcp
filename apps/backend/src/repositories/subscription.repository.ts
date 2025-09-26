import { subscriptionQueries } from '../db/query-helpers';
import type { Subscription } from '@my-eb-app/shared';

export class SubscriptionRepository {
  async findByUserId(userId: string): Promise<Subscription | null> {
    return subscriptionQueries.findByUserId(userId);
  }

  async findByStripeCustomerId(stripeCustomerId: string): Promise<Subscription | null> {
    return subscriptionQueries.findByStripeCustomerId(stripeCustomerId);
  }

  async create(data: Omit<Subscription, 'id' | 'created_at' | 'updated_at'>): Promise<Subscription> {
    return subscriptionQueries.create(data);
  }

  async updateByUserId(
    userId: string,
    data: Partial<Omit<Subscription, 'id' | 'user_id' | 'created_at' | 'updated_at'>>
  ): Promise<Subscription | null> {
    return subscriptionQueries.updateByUserId(userId, data);
  }

  async updateStripeInfo(
    userId: string,
    stripeCustomerId: string,
    stripeSubscriptionId: string,
    status: string,
    tier: string
  ): Promise<Subscription | null> {
    return this.updateByUserId(userId, {
      stripe_customer_id: stripeCustomerId,
      stripe_subscription_id: stripeSubscriptionId,
      status: status as Subscription['status'],
      tier: tier as Subscription['tier'],
    });
  }

  async findOrCreateForUser(userId: string): Promise<Subscription> {
    const existing = await this.findByUserId(userId);
    if (existing) return existing;

    return this.create({
      user_id: userId,
      status: 'free',
      tier: 'free',
      stripe_customer_id: null,
      stripe_subscription_id: null,
      source: null,
      current_period_start: null,
      current_period_end: null,
      cancel_at: null,
      canceled_at: null,
      trial_start: null,
      trial_end: null,
      metadata: null,
    });
  }
}