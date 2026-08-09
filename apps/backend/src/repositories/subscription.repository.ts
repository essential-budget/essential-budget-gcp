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

/**
 * A subscription row joined to the identity the Paddle recovery paths need:
 * `pgUserId` for every database write, `firebaseUid` for SSE routing only.
 * Returned by the two lookups the webhook cannot use (`findByUserId` needs a
 * user id, and Paddle's adjustment/reconciliation payloads carry only Paddle
 * ids).
 */
export interface PaddleSubscriptionRow {
  /** `subscriptions.id` - the sweep's rotation cursor. */
  rowId: string;
  pgUserId: string;
  firebaseUid: string;
  email: string;
  paddleSubscriptionId: string | null;
  status: string | null;
  /**
   * The stored pending-cancellation flag (D-061). Carried on the recovery row
   * because the sweep has to know whether Paddle's `scheduled_change` still
   * agrees with it: this is the only user-visible subscription fact whose sole
   * live writer is a single webhook, and a lost `subscription.updated` would
   * otherwise leave a paying customer reading "Will cancel on ..." forever.
   * Never null - the column is NOT NULL DEFAULT FALSE.
   */
  cancelAtPeriodEnd: boolean;
}

/**
 * Local statuses the hourly sweep re-verifies against Paddle (D-059). A
 * `canceled`/`free` row has nothing left to lose, and the sweep never
 * restores an entitlement, so re-reading it would cost a Paddle call for no
 * possible state change.
 */
export const RECHECKABLE_SUBSCRIPTION_STATUSES = [
  'active',
  'trialing',
  'past_due',
  'paused',
] as const;

/**
 * Paddle's terminal subscription status: billing has stopped for good and
 * `current_billing_period` is null (verified 2026-08-09,
 * https://developer.paddle.com/api-reference/subscriptions/get-subscription).
 *
 * Declared here rather than in the lifecycle service - which re-exports it, so
 * every existing importer is unchanged - because the upsert statement needs it
 * too (a terminal row has no scheduled cancellation left to advertise) and the
 * lifecycle service already imports this module.
 */
export const PADDLE_CANCELED_STATUS = 'canceled';

/** Sorts before every real UUID: the sweep cursor's "start from the top". */
export const SUBSCRIPTION_CURSOR_START = '00000000-0000-0000-0000-000000000000';

/**
 * Optimistic guard for a write whose DECISION was made from an earlier
 * snapshot of the row.
 *
 * The hourly sweep reads a page of up to a hundred rows, then spends one
 * Paddle round-trip per row before writing any of them, so a webhook can move
 * a row between the read and the write. Writing unconditionally there is the
 * check-then-act pattern AGENTS.md rule 4 forbids, on a money path: a user who
 * canceled and immediately resubscribed would have the fresh subscription
 * torn down by a decision made about the old one.
 *
 * Every field set here is ANDed into the statement's `WHERE`, so the write
 * either applies to the exact row that was decided about or does not happen at
 * all. `null`/omitted means "do not constrain on this column".
 */
export interface SubscriptionWriteGuard {
  /** The Paddle subscription id the decision was made about. */
  paddleSubscriptionId?: string | null;
  /** The local status the decision was made against. */
  status?: string | null;
  /**
   * MONEY-PATH REPLAY GUARD. Set by a write whose authority is a completed
   * Paddle transaction, with the subscription that money bought and the moment
   * Paddle billed it.
   *
   * A completed payment is not by itself proof that the entitlement is owed
   * TODAY, because this path is replayed at arbitrary ages: the hourly job
   * lists every transaction Paddle has touched since the last watermark and
   * creating an adjustment (an approved chargeback) touches the transaction it
   * adjusts, and the authenticated reconcile endpoint lets the user point the
   * same processor at any transaction of their own. So a payment states the
   * AGE of its money and may only overwrite state that is older:
   *
   *   1. it may not revive an entitlement the row has already ended. A write
   *      is refused when the row is not currently entitled
   *      (`premium_lapsed_at` is stamped) and this money is not newer than
   *      `GREATEST(canceled_at, premium_lapsed_at)`. Without it, the hourly
   *      replay would re-grant `{active, premium}` an hour after a chargeback
   *      deliberately revoked it (D-068), clear `premium_lapsed_at` and reset
   *      the Plaid reaper's clock - the sweep's downgrade-only policy defeated
   *      through the one leg it does not govern - and an old payment would
   *      flip a legitimately `past_due` row back to premium.
   *   2. it may not move the row's identity BACKWARD. A write is refused when
   *      the row already names a DIFFERENT subscription and this money is not
   *      newer than `subscription_evidence_at`, the clock behind that name
   *      (migration 130). Otherwise a replayed payment for a subscription the
   *      customer has replaced would re-point `subscription_id` at the dead
   *      one, and the hourly sweep - which re-reads exactly that column, and
   *      whose own guard would then match the corrupted row - would cancel a
   *      paying customer: owner demotions, share revocations, credit
   *      revocation and every Plaid connection removed, none of it reversible.
   *
   * What still grants: money for the subscription the row already holds while
   * it is entitled (the ordinary recovery of a lost `transaction.completed`);
   * money newer than the ending, because Paddle does not cancel a subscription
   * over a chargeback and the customer who paid the next period must get what
   * they paid for; the first payment on a row that names no subscription at
   * all, which has no identity to protect and nothing to replay.
   *
   * Both predicates are written in POSITIVE form, so an unknown `paidAt` (a
   * payload with no usable timestamp) satisfies neither and the write is
   * refused. Refusing is the safe direction: granting is the direction that
   * undoes a revocation.
   */
  payment?: {
    /** The Paddle subscription this money belongs to. */
    subscriptionId: string;
    /** When Paddle billed it; null when the payload carried no timestamp. */
    paidAt: Date | null;
  };
}

export class SubscriptionRepository extends BaseRepository<Subscription> {
  async findByUserId(userId: string): Promise<Subscription | null> {
    const subscription = await this.queryFindByUserId(userId);
    return subscription ? this.transformToFrontend(subscription) : null;
  }

  /**
   * Create or update the user's single subscription row.
   *
   * `guard` makes the write CONDITIONAL on the row still matching the
   * snapshot the caller decided from (see `SubscriptionWriteGuard`). When the
   * guard does not match, nothing is written, no SSE event is published, and
   * this returns `null` so the caller can skip the consequences of a decision
   * that is now stale. Without a guard the write is unconditional, which is
   * correct for a caller holding present-tense authority (a signed webhook).
   */
  async upsert(
    data: SubscriptionData,
    guard?: SubscriptionWriteGuard,
  ): Promise<Subscription | null> {
    // Check if subscription exists to determine if this is create or update
    const existing = await this.findByUserId(
      (data.user_id || data.userId) as string,
    );
    const operation = existing ? 'updated' : 'created';

    // A caller that decided from a SNAPSHOT of the row had already read it, so
    // a missing row means the decision is stale. The `ON CONFLICT` guard below
    // protects the UPDATE path; this protects the INSERT path, which no
    // conflict predicate can reach. It can only ever skip a write, never allow
    // one. The money-path `payment` guard makes no snapshot claim and is
    // deliberately excluded: a first subscription payment legitimately INSERTs,
    // and a row that does not exist has no revoked entitlement to resurrect.
    const guardsASnapshot =
      guard?.paddleSubscriptionId !== undefined || guard?.status !== undefined;
    if (guardsASnapshot && !existing?.id) {
      console.warn(
        '[SUBSCRIPTION] Guarded write skipped: no subscription row for user',
        { userId: data.user_id || data.userId, guard },
      );
      return null;
    }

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
      // `??`, not `||`: `false` is a real value here (the webhook says so
      // explicitly when Paddle removes a scheduled cancellation), and `||`
      // would collapse it into "omitted", leaving a stale `true` behind.
      cancel_at_period_end:
        data.cancel_at_period_end ?? data.cancelAtPeriodEnd ?? undefined,
      canceled_at: data.canceled_at || data.canceledAt,
      trial_start: data.trial_start || data.trialStart,
      trial_end: data.trial_end || data.trialEnd,
    };

    const subscription = await this.queryUpsert(dbData, guard);
    if (!subscription) {
      // Only a guarded write can come back empty: either the row moved between
      // the caller's snapshot and this statement (the newer state wins), or the
      // write is a replay of money this row was already written off after.
      console.warn(
        '[SUBSCRIPTION] Guarded write skipped: the row no longer matches the conditions it was decided from',
        { userId: dbData.user_id, guard },
      );
      return null;
    }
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

  /**
   * Find the local subscription behind a Paddle adjustment (refund /
   * chargeback). Adjustments carry no `custom_data`, so the Firebase UID the
   * rest of the webhook path keys on is not available: the Paddle
   * subscription id is the primary key, and the customer id is the fallback
   * for a row whose `subscription.created` webhook never landed (a
   * `transaction.completed` still stores `customer_id`).
   *
   * Returns null when neither id is known locally, so the caller logs and
   * takes no entitlement action rather than guessing at a user.
   */
  async findByPaddleIds(params: {
    subscriptionId?: string | null;
    customerId?: string | null;
  }): Promise<PaddleSubscriptionRow | null> {
    const subscriptionId = params.subscriptionId || null;
    const customerId = params.customerId || null;
    if (!subscriptionId && !customerId) return null;

    // row-security-ignore: System operation - Paddle webhook callback keyed
    // by Paddle-issued ids; there is no requesting user to scope to.
    const [row] = await this.sqlClient<
      Array<{
        id: string;
        user_id: string;
        firebase_uid: string;
        email: string;
        subscription_id: string | null;
        status: string | null;
        cancel_at_period_end: boolean;
      }>
    >`
      SELECT s.id, s.user_id, u.firebase_uid, u.email, s.subscription_id, s.status,
             s.cancel_at_period_end
      FROM subscriptions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE (${subscriptionId}::text IS NOT NULL AND s.subscription_id = ${subscriptionId})
         OR (${customerId}::text IS NOT NULL AND s.customer_id = ${customerId})
      ORDER BY (s.subscription_id = ${subscriptionId}) DESC NULLS LAST
      LIMIT 1
    `;

    return row ? this.toPaddleSubscriptionRow(row) : null;
  }

  /**
   * One page of the rotating re-verification sweep (D-059), ordered by
   * primary key so the caller can carry a cursor between hourly runs and
   * bound its Paddle API calls per run.
   */
  async listSubscriptionsForRecheck(params: {
    afterId: string;
    limit: number;
  }): Promise<PaddleSubscriptionRow[]> {
    // row-security-ignore: Job - sweeps every Paddle-backed subscription,
    // protected by CRON_AUTH_TOKEN; there is no requesting user to scope to.
    const rows = await this.sqlClient<
      Array<{
        id: string;
        user_id: string;
        firebase_uid: string;
        email: string;
        subscription_id: string | null;
        status: string | null;
        cancel_at_period_end: boolean;
      }>
    >`
      SELECT s.id, s.user_id, u.firebase_uid, u.email, s.subscription_id, s.status,
             s.cancel_at_period_end
      FROM subscriptions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE s.subscription_id IS NOT NULL
        AND s.status = ANY(${[...RECHECKABLE_SUBSCRIPTION_STATUSES]}::text[])
        AND s.id > ${params.afterId}::uuid
      ORDER BY s.id
      LIMIT ${params.limit}
    `;

    return rows.map((row) => this.toPaddleSubscriptionRow(row));
  }

  private toPaddleSubscriptionRow(row: {
    id: string;
    user_id: string;
    firebase_uid: string;
    email: string;
    subscription_id: string | null;
    status: string | null;
    cancel_at_period_end: boolean;
  }): PaddleSubscriptionRow {
    return {
      rowId: row.id,
      pgUserId: row.user_id,
      firebaseUid: row.firebase_uid,
      email: row.email,
      paddleSubscriptionId: row.subscription_id,
      status: row.status,
      // NOT NULL in the schema; `?? false` only covers a row shape that
      // predates the column, never a meaningful null.
      cancelAtPeriodEnd: row.cancel_at_period_end ?? false,
    };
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
      cancel_at_period_end: undefined,
      canceled_at: undefined,
      trial_start: undefined,
      trial_end: undefined,
    });
  }

  private async queryFindByUserId(userId: string) {
    // row-security-ignore: Called after route-level authorization; userId from authenticated context
    const result = await this.sqlClient`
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
        s.cancel_at_period_end,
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

  private async queryUpsert(
    data: {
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
      cancel_at_period_end?: boolean;
      canceled_at?: Date;
      trial_start?: Date;
      trial_end?: Date;
    },
    guard?: SubscriptionWriteGuard,
  ) {
    // `status` and `tier` are the two columns whose INSERT value is a DEFAULT
    // ('free') rather than the caller's value, so `EXCLUDED.<col>` can never
    // be NULL for them and `COALESCE(EXCLUDED.<col>, subscriptions.<col>)`
    // silently resolves to 'free' on a partial update. The update clause
    // therefore binds the caller's value directly: an omitted status or tier
    // is a genuine no-op on an existing row, which is what every other column
    // here already promises.
    const statusUpdate = data.status ?? null;
    const tierUpdate = data.tier ?? null;
    // `cancel_at_period_end` is NOT NULL DEFAULT FALSE (migration 131), so
    // `EXCLUDED.cancel_at_period_end` is FALSE rather than NULL on a partial
    // update - the same trap `status`/`tier` fall into above. The caller's
    // value is therefore bound directly, and NULL means "not stated".
    const cancelAtPeriodEndUpdate = data.cancel_at_period_end ?? null;
    // A guarded write applies only while the row still matches the snapshot
    // the caller decided from; a NULL field does not constrain.
    const guardSubscriptionId = guard?.paddleSubscriptionId ?? null;
    const guardStatus = guard?.status ?? null;
    // The money-path replay guard (see `SubscriptionWriteGuard.payment`).
    const paymentSubscriptionId = guard?.payment?.subscriptionId ?? null;
    const paidAt = guard?.payment?.paidAt ?? null;

    // row-security-ignore: System operation - webhook/payment processor callbacks; user_id from trusted source
    const [subscription] = await this.sqlClient`
      INSERT INTO subscriptions (
        user_id, customer_id, subscription_id, transaction_id,
        status, tier, source, current_period_start, current_period_end,
        cancel_at, cancel_at_period_end, canceled_at, trial_start, trial_end,
        premium_lapsed_at, subscription_evidence_at
      ) VALUES (
        ${data.user_id}, ${data.customer_id || null},
        ${data.subscription_id || null}, ${data.transaction_id || null},
        ${data.status || 'free'}, ${data.tier || 'free'}, ${data.source || null},
        ${data.current_period_start || null}, ${data.current_period_end || null},
        ${data.cancel_at || null},
        COALESCE(${cancelAtPeriodEndUpdate}::boolean, FALSE),
        ${data.canceled_at || null},
        ${data.trial_start || null}, ${data.trial_end || null},
        CASE WHEN ${data.status || 'free'} = 'active' THEN NULL ELSE NOW() END,
        -- How fresh the evidence behind this row's subscription_id is
        -- (migration 130). A payment states its own moment; any other writer
        -- of the id holds present-tense authority, so its evidence is NOW().
        CASE
          WHEN ${paymentSubscriptionId}::text IS NOT NULL THEN ${paidAt}::timestamptz
          WHEN ${data.subscription_id || null}::text IS NOT NULL THEN NOW()
          ELSE NULL
        END
      )
      ON CONFLICT (user_id) DO UPDATE SET
        customer_id = COALESCE(EXCLUDED.customer_id, subscriptions.customer_id),
        subscription_id = COALESCE(EXCLUDED.subscription_id, subscriptions.subscription_id),
        transaction_id = COALESCE(EXCLUDED.transaction_id, subscriptions.transaction_id),
        status = COALESCE(${statusUpdate}::text, subscriptions.status),
        tier = COALESCE(${tierUpdate}::text, subscriptions.tier),
        source = COALESCE(EXCLUDED.source, subscriptions.source),
        current_period_start = COALESCE(EXCLUDED.current_period_start, subscriptions.current_period_start),
        current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
        cancel_at = COALESCE(EXCLUDED.cancel_at, subscriptions.cancel_at),
        -- Whether a cancellation is SCHEDULED (D-061). One rule for every
        -- caller, like premium_lapsed_at below, because the ways it goes stale
        -- are not things a caller thinks about:
        --   1. a caller that states it wins - the subscription.updated webhook
        --      is the authority, and it fires when Paddle both creates AND
        --      removes a scheduled change;
        --   2. otherwise a write that moves the row onto a DIFFERENT Paddle
        --      subscription clears it. A resubscribe mints a new id (Paddle
        --      cannot reactivate a canceled subscription) and inherits no
        --      scheduled change, so without this a fresh paying subscriber
        --      would be shown "Will cancel on ..." until their next webhook;
        --   3. so does reaching the terminal canceled status: the scheduled
        --      change has executed, and nothing is pending after it.
        -- Anything else (a past_due recovery, a period-end refresh) leaves it
        -- alone: a suspended subscription can still be scheduled to cancel.
        cancel_at_period_end = CASE
          WHEN ${cancelAtPeriodEndUpdate}::boolean IS NOT NULL
            THEN ${cancelAtPeriodEndUpdate}::boolean
          WHEN EXCLUDED.subscription_id IS NOT NULL
            AND EXCLUDED.subscription_id IS DISTINCT FROM subscriptions.subscription_id
            THEN FALSE
          WHEN COALESCE(${statusUpdate}::text, subscriptions.status) = ${PADDLE_CANCELED_STATUS}
            THEN FALSE
          ELSE subscriptions.cancel_at_period_end
        END,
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
          WHEN COALESCE(${statusUpdate}::text, subscriptions.status) = 'active'
            THEN NULL
          WHEN subscriptions.premium_lapsed_at IS NOT NULL
            THEN subscriptions.premium_lapsed_at
          ELSE NOW()
        END,
        plaid_removal_warned_at = CASE
          WHEN COALESCE(${statusUpdate}::text, subscriptions.status) = 'active'
            THEN NULL
          ELSE subscriptions.plaid_removal_warned_at
        END,
        -- The identity's own clock advances only forward: the newest money for
        -- the subscription this row holds, or NOW() for a present-tense writer
        -- of the id. GREATEST ignores NULLs, so a payment with no usable
        -- timestamp leaves the stamp exactly where it was rather than
        -- overstating how fresh the identity is.
        subscription_evidence_at = CASE
          WHEN ${paymentSubscriptionId}::text IS NOT NULL
            THEN GREATEST(${paidAt}::timestamptz, subscriptions.subscription_evidence_at)
          WHEN EXCLUDED.subscription_id IS NOT NULL
            THEN NOW()
          ELSE subscriptions.subscription_evidence_at
        END,
        updated_at = NOW()
      WHERE (${guardSubscriptionId}::text IS NULL
             OR subscriptions.subscription_id = ${guardSubscriptionId})
        AND (${guardStatus}::text IS NULL
             OR subscriptions.status = ${guardStatus})
        -- Money already written off cannot buy the entitlement back: a row
        -- that is not currently entitled (premium_lapsed_at is stamped) and
        -- that names a subscription needs money NEWER than its ending. A row
        -- naming no subscription has no recorded payment to replay.
        AND (${paymentSubscriptionId}::text IS NULL
             OR subscriptions.premium_lapsed_at IS NULL
             OR subscriptions.subscription_id IS NULL
             OR ${paidAt}::timestamptz > GREATEST(subscriptions.canceled_at,
                                                  subscriptions.premium_lapsed_at))
        -- ...and money can only move the identity FORWARD. Re-pointing the row
        -- at a DIFFERENT subscription takes money newer than the evidence
        -- behind the one already stored, or a replayed payment for a
        -- subscription the customer replaced would hand the sweep a dead id to
        -- cancel a paying customer over (migration 130).
        AND (${paymentSubscriptionId}::text IS NULL
             OR subscriptions.subscription_id IS NULL
             OR subscriptions.subscription_id = ${paymentSubscriptionId}
             OR ${paidAt}::timestamptz > subscriptions.subscription_evidence_at)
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
