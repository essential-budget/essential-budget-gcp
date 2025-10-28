import { sql } from '../db/config';
import { BaseRepository } from './base.repository';
import { createBaseEvent } from '../types/events';
import type { SubscriptionChangeEvent } from '../types/events';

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

export class SubscriptionRepository extends BaseRepository<Subscription> {
  async findByUserId(userId: string): Promise<Subscription | null> {
    const subscription = await this.queryFindByUserId(userId);
    return subscription ? this.transformToFrontend(subscription) : null;
  }

  async upsert(data: SubscriptionData): Promise<Subscription | null> {
    // Check if subscription exists to determine if this is create or update
    const existing = await this.findByUserId((data.user_id || data.userId) as string);
    const operation = existing ? 'updated' : 'created';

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

    const subscription = await this.queryUpsert(dbData);
    const transformedSubscription = this.transformToFrontend(subscription);

    // Publish SSE event to notify all user devices
    // We need to look up the Firebase UID from the PostgreSQL user ID
    if (transformedSubscription) {
      try {
        // Get the user's Firebase UID from PostgreSQL
        const [user] = await this.sqlClient<Array<{ firebase_uid: string }>>`
          SELECT firebase_uid FROM users WHERE id = ${transformedSubscription.userId}::uuid
        `;

        if (user?.firebase_uid) {
          const event: SubscriptionChangeEvent = {
            ...createBaseEvent('subscription', operation, user.firebase_uid, undefined, this.correlationId),
            eventType: 'subscription',
            entityId: transformedSubscription.id,
            data: transformedSubscription,
          };

          await this.publishEvent(event);
        }
      } catch (error) {
        // Log error but don't fail the subscription update
        console.error('[SUBSCRIPTION] Failed to publish SSE event:', error);
      }
    }

    return transformedSubscription;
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

  private async queryFindByUserId(userId: string) {
    const result = await sql`
      SELECT
        s.id,
        s.user_id,
        s.stripe_customer_id,
        s.stripe_subscription_id,
        s.status,
        s.tier,
        s.source,
        s.current_period_start,
        s.current_period_end,
        s.expires_at,
        s.cancel_at,
        s.canceled_at,
        s.trial_start,
        s.trial_end,
        s.created_at,
        s.updated_at,
        u.manual_premium_override,
        u.manual_premium_reason,
        u.manual_premium_set_at,
        u.manual_premium_set_by
      FROM users u
      LEFT JOIN subscriptions s ON s.user_id = u.id
      WHERE u.id = ${userId}
    `;

    return result[0] || null;
  }

  private async queryUpsert(data: {
    user_id: string;
    stripe_customer_id?: string;
    stripe_subscription_id?: string;
    status?: string;
    tier?: string;
    source?: string;
    current_period_start?: Date;
    current_period_end?: Date;
    cancel_at?: Date;
    canceled_at?: Date;
    trial_start?: Date;
    trial_end?: Date;
  }) {
    const [subscription] = await sql`
      INSERT INTO subscriptions (
        user_id, stripe_customer_id, stripe_subscription_id,
        status, tier, source, current_period_start, current_period_end,
        cancel_at, canceled_at, trial_start, trial_end
      ) VALUES (
        ${data.user_id}, ${data.stripe_customer_id || null},
        ${data.stripe_subscription_id || null}, ${data.status || 'free'},
        ${data.tier || 'free'}, ${data.source || null},
        ${data.current_period_start || null}, ${data.current_period_end || null},
        ${data.cancel_at || null}, ${data.canceled_at || null},
        ${data.trial_start || null}, ${data.trial_end || null}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        stripe_customer_id = EXCLUDED.stripe_customer_id,
        stripe_subscription_id = EXCLUDED.stripe_subscription_id,
        status = EXCLUDED.status,
        tier = EXCLUDED.tier,
        source = EXCLUDED.source,
        current_period_start = EXCLUDED.current_period_start,
        current_period_end = EXCLUDED.current_period_end,
        cancel_at = EXCLUDED.cancel_at,
        canceled_at = EXCLUDED.canceled_at,
        trial_start = EXCLUDED.trial_start,
        trial_end = EXCLUDED.trial_end,
        updated_at = NOW()
      RETURNING *
    `;
    return subscription;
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

/**
 * Factory function to create a new SubscriptionRepository instance
 */
export function createSubscriptionRepository(options?: import('./base.repository').RepositoryOptions): SubscriptionRepository {
  return new SubscriptionRepository(options);
}

// Singleton instance - will be removed after migration
