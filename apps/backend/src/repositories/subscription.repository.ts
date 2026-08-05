import { sql } from '../db/config';
import { BaseRepository } from './base.repository';
import { createBaseEvent } from '../types/events';
import type { SubscriptionChangeEvent } from '../types/events';

export interface Subscription {
  id: string | null;
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  transactionId?: string;
  status: string | null;
  tier: string | null;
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
  createdAt: Date | null;
  updatedAt: Date | null;
}

interface SubscriptionData {
  user_id?: string;
  userId?: string;
  customer_id?: string;
  customerId?: string;
  subscription_id?: string;
  subscriptionId?: string;
  transaction_id?: string;
  transactionId?: string;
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
    const existing = await this.findByUserId(
      (data.user_id || data.userId) as string,
    );
    const operation = existing ? 'updated' : 'created';

    const dbData = {
      user_id: (data.user_id || data.userId) as string,
      customer_id: data.customer_id || data.customerId,
      subscription_id: data.subscription_id || data.subscriptionId,
      transaction_id: data.transaction_id || data.transactionId,
      status: data.status,
      tier: data.tier,
      source: data.source,
      current_period_start:
        data.current_period_start || data.currentPeriodStart,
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
        // row-security-ignore: System operation - lookup Firebase UID for SSE notification
        // Get the user's Firebase UID from PostgreSQL
        const [user] = await this.sqlClient<Array<{ firebase_uid: string }>>`
          SELECT firebase_uid FROM users WHERE id = ${transformedSubscription.userId}::uuid
        `;

        if (!user?.firebase_uid) {
          console.warn(
            '[SUBSCRIPTION] Cannot publish SSE: No firebase_uid found for user',
            transformedSubscription.userId,
          );
        } else if (!transformedSubscription.id) {
          console.warn(
            '[SUBSCRIPTION] Cannot publish SSE: No subscription ID in transformed data',
          );
        } else {
          const event: SubscriptionChangeEvent = {
            ...createBaseEvent(
              'subscription',
              operation,
              user.firebase_uid,
              undefined,
              this.correlationId,
            ),
            eventType: 'subscription',
            entityId: transformedSubscription.id,
            data: transformedSubscription,
          };

          console.info('[SUBSCRIPTION] Publishing SSE event:', {
            operation,
            firebaseUid: user.firebase_uid,
            subscriptionId: transformedSubscription.id,
            status: transformedSubscription.status,
          });

          await this.publishEvent(event);
        }
      } catch (error) {
        // Log error but don't fail the subscription update
        console.error('[SUBSCRIPTION] Failed to publish SSE event:', error);
      }
    } else {
      console.warn(
        '[SUBSCRIPTION] Cannot publish SSE: transformedSubscription is null',
      );
    }

    return transformedSubscription;
  }

  async findOrCreateForUser(userId: string) {
    const existing = await this.findByUserId(userId);
    if (existing) return existing;

    return this.upsert({
      user_id: userId,
      status: 'free',
      tier: 'free',
      customer_id: undefined,
      subscription_id: undefined,
      transaction_id: undefined,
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
    // row-security-ignore: Called after route-level authorization; userId from authenticated context
    const result = await sql`
      SELECT
        s.id,
        s.user_id,
        s.customer_id,
        s.subscription_id,
        s.transaction_id,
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
    customer_id?: string;
    subscription_id?: string;
    transaction_id?: string;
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
    // row-security-ignore: System operation - webhook/payment processor callbacks; user_id from trusted source
    const [subscription] = await sql`
      INSERT INTO subscriptions (
        user_id, customer_id, subscription_id, transaction_id,
        status, tier, source, current_period_start, current_period_end,
        cancel_at, canceled_at, trial_start, trial_end, premium_lapsed_at
      ) VALUES (
        ${data.user_id}, ${data.customer_id || null},
        ${data.subscription_id || null}, ${data.transaction_id || null},
        ${data.status || 'free'}, ${data.tier || 'free'}, ${data.source || null},
        ${data.current_period_start || null}, ${data.current_period_end || null},
        ${data.cancel_at || null}, ${data.canceled_at || null},
        ${data.trial_start || null}, ${data.trial_end || null},
        CASE WHEN ${data.status || 'free'} = 'active' THEN NULL ELSE NOW() END
      )
      ON CONFLICT (user_id) DO UPDATE SET
        customer_id = COALESCE(EXCLUDED.customer_id, subscriptions.customer_id),
        subscription_id = COALESCE(EXCLUDED.subscription_id, subscriptions.subscription_id),
        transaction_id = COALESCE(EXCLUDED.transaction_id, subscriptions.transaction_id),
        status = COALESCE(EXCLUDED.status, subscriptions.status),
        tier = COALESCE(EXCLUDED.tier, subscriptions.tier),
        source = COALESCE(EXCLUDED.source, subscriptions.source),
        current_period_start = COALESCE(EXCLUDED.current_period_start, subscriptions.current_period_start),
        current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
        cancel_at = COALESCE(EXCLUDED.cancel_at, subscriptions.cancel_at),
        canceled_at = COALESCE(EXCLUDED.canceled_at, subscriptions.canceled_at),
        trial_start = COALESCE(EXCLUDED.trial_start, subscriptions.trial_start),
        trial_end = COALESCE(EXCLUDED.trial_end, subscriptions.trial_end),
        -- Stamp the moment this subscription stops being active, and clear it
        -- when it comes back. This is the clock the nightly Plaid reaper runs
        -- on: updated_at cannot serve, because Paddle retries a failed
        -- payment up to seven times across its 30-day dunning window and each
        -- webhook would push the deadline out again. Written here rather than
        -- in the webhook handlers so every path that changes status is
        -- covered by one rule.
        premium_lapsed_at = CASE
          WHEN COALESCE(EXCLUDED.status, subscriptions.status) = 'active'
            THEN NULL
          WHEN subscriptions.premium_lapsed_at IS NOT NULL
            THEN subscriptions.premium_lapsed_at
          ELSE NOW()
        END,
        plaid_removal_warned_at = CASE
          WHEN COALESCE(EXCLUDED.status, subscriptions.status) = 'active'
            THEN NULL
          ELSE subscriptions.plaid_removal_warned_at
        END,
        updated_at = NOW()
      RETURNING *
    `;
    return subscription;
  }

  private transformToFrontend(
    subscription: Record<string, unknown> | null,
  ): Subscription | null {
    if (!subscription) return null;

    // If no subscription record (id is null) and no manual premium override,
    // this is a standard free user. Do not return a Subscription object.
    if (!subscription.id && !subscription.manual_premium_override) {
      return null;
    }

    return {
      id: (subscription.id as string) || null,
      userId: (subscription.user_id as string) || null,
      customerId: (subscription.customer_id as string) || null,
      subscriptionId: (subscription.subscription_id as string) || null,
      transactionId: subscription.transaction_id as string | undefined,
      status: (subscription.status as string) || null,
      tier: (subscription.tier as string) || null,
      source: subscription.source as string | undefined,
      currentPeriodStart: subscription.current_period_start as Date | undefined,
      currentPeriodEnd: subscription.current_period_end as Date | undefined,
      cancelAt: subscription.cancel_at as Date | undefined,
      cancelAtPeriodEnd: subscription.cancel_at_period_end as
        | boolean
        | undefined,
      canceledAt: subscription.canceled_at as Date | undefined,
      trialStart: subscription.trial_start as Date | undefined,
      trialEnd: subscription.trial_end as Date | undefined,
      manualPremiumOverride: subscription.manual_premium_override as
        | boolean
        | undefined,
      manualPremiumReason: subscription.manual_premium_reason as
        | string
        | undefined,
      manualPremiumSetAt: subscription.manual_premium_set_at as
        | Date
        | undefined,
      manualPremiumSetBy: subscription.manual_premium_set_by as
        | string
        | undefined,
      createdAt: (subscription.created_at as Date) || null,
      updatedAt: (subscription.updated_at as Date) || null,
    };
  }
}

/**
 * Factory function to create a new SubscriptionRepository instance
 */
export function createSubscriptionRepository(
  options?: import('./base.repository').RepositoryOptions,
): SubscriptionRepository {
  return new SubscriptionRepository(options);
}

// Singleton instance - will be removed after migration
