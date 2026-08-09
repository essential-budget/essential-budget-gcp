/**
 * Subscription Lifecycle Service
 *
 * ONE implementation of "this Paddle subscription changed state, apply the
 * consequences", shared by every path that can learn about the change:
 *
 *   1. the Paddle webhook (`subscription.canceled`)  - the primary path;
 *   2. the hourly reconciliation sweep               - repairs a webhook that
 *      never arrived (defect D-059);
 *   3. the approved-chargeback handler               - the customer clawed the
 *      payment back (defect D-068).
 *
 * Before this module the cancellation consequence chain lived inline in the
 * webhook route, so the other two paths had nothing to call: a lost
 * `subscription.canceled` left `{status:'active', tier:'premium'}` forever
 * (free premium plus ongoing per-item Plaid billing), and an approved
 * chargeback logged "no credit action needed" and changed nothing.
 *
 * WRITES ARE GUARDED, NOT BLIND. Paths 2 and 3 decide from a row they read
 * earlier and write it up to a hundred Paddle round-trips later, so every
 * write they make is conditioned on the row still matching that snapshot
 * (`SubscriptionUserContext.expect`). A `subscription.created` or
 * `transaction.completed` that landed in between is newer evidence and wins;
 * the sweep reports `'none'` and retries next hour. Path 1 holds present-tense
 * authority (Paddle signed it just now) and writes unconditionally.
 *
 * PADDLE VOCABULARY (verified 2026-08-09 against the current API reference,
 * https://developer.paddle.com/api-reference/subscriptions/get-subscription):
 * subscription `status` is one of `active`, `trialing`, `past_due`, `paused`,
 * `canceled`. `canceled` is terminal - Paddle stops billing and
 * `current_billing_period` becomes null.
 */

import {
  createSubscriptionRepository,
  PADDLE_CANCELED_STATUS,
  type PaddleSubscriptionRow,
  type SubscriptionWriteGuard,
} from '../repositories/subscription.repository';
import { handlePremiumExpiration } from '../lib/services/premium-expiration.service';
import { createCreditsService } from './credits.service';
import { removePlaidConnectionsForUser } from './plaid-teardown.service';
import { getSubscriptionFromPaddle } from '../lib/services/paddle-client';

// ============================================================================
// TYPES
// ============================================================================

/** Paddle's documented subscription status vocabulary. */
export const PADDLE_ACTIVE_STATUSES = ['active', 'trialing'] as const;
/** Non-terminal trouble states: billing may still recover. */
export const PADDLE_SUSPENDED_STATUSES = ['past_due', 'paused'] as const;
/**
 * Terminal: Paddle has stopped billing for good. Defined next to the upsert
 * that also has to recognize it (`subscription.repository.ts`) and re-exported
 * here, where the policy reads, so the two can never drift apart.
 */
export { PADDLE_CANCELED_STATUS };

/**
 * Paddle's `scheduled_change.action` for a cancellation booked at period end
 * (verified 2026-08-09,
 * https://developer.paddle.com/api-reference/subscriptions/get-subscription):
 * the action vocabulary is `cancel`, `pause`, `resume`, and the field is null
 * when nothing is pending. Only `cancel` concerns `cancel_at_period_end`.
 */
export const PADDLE_SCHEDULED_CHANGE_CANCEL = 'cancel';

/**
 * What local state should become, given what Paddle reports.
 * Computed by a pure function so the policy is testable without any I/O.
 *
 * `cancelAtPeriodEnd` rides along with the status writes rather than being a
 * write of its own, because both writes are addressed to the row by the SAME
 * guard (`{subscription_id, status}`): a second statement issued after the
 * first changed `status` would no longer match its own guard. `schedule` is
 * the case where there is no status write to ride: Paddle agrees about status
 * and disagrees only about the scheduled cancellation.
 */
export type SubscriptionConvergence =
  | { action: 'none'; reason: string }
  | { action: 'cancel' }
  | { action: 'record'; status: string; cancelAtPeriodEnd: boolean }
  | { action: 'activate'; status: string; cancelAtPeriodEnd: boolean }
  | { action: 'schedule'; cancelAtPeriodEnd: boolean };

export interface SubscriptionUserContext {
  pgUserId: string;
  firebaseUid: string;
  userEmail: string;
  requestId: string;
  /** Paddle's current billing period end, when the caller has it. */
  currentPeriodEnd?: Date | null;
  /**
   * Paddle's scheduled-cancellation answer, when the caller has just read it.
   * Omitted means "not stated": the upsert then leaves the stored flag alone.
   */
  cancelAtPeriodEnd?: boolean;
  /**
   * Snapshot the decision was made from, for a caller that read the row
   * earlier than it writes (the hourly sweep, the chargeback lookup). Every
   * write below is conditioned on it, so a webhook that moved the row in
   * between wins instead of being overwritten. A caller with present-tense
   * authority (a signed `subscription.canceled`) leaves it undefined.
   */
  expect?: SubscriptionWriteGuard;
}

export interface SubscriptionCancellationResult {
  /**
   * False when a guarded write did not apply: the row had already moved on,
   * so NO consequence ran and the counts below are all zero. Callers must not
   * report a cancellation they did not perform.
   */
  applied: boolean;
  creditsRevoked: number;
  budgetsProcessed: number;
  ownerDemotions: number;
  sharesRevoked: number;
  plaidRemoved: number;
  plaidRetained: number;
}

/** Outcome of an adjustment (refund / chargeback) tied to a subscription. */
export type SubscriptionAdjustmentOutcome =
  | { handled: 'ignored'; reason: string }
  | { handled: 'canceled'; pgUserId: string }
  | { handled: 'converged'; pgUserId: string; convergence: string };

/**
 * Injectable collaborators. Every function takes the holder as its last
 * argument so unit tests swap real services without a process-global
 * `mock.module` (the D-034/D-035 hazard class).
 */
export interface SubscriptionLifecycleDeps {
  createSubscriptionRepository: typeof createSubscriptionRepository;
  handlePremiumExpiration: typeof handlePremiumExpiration;
  createCreditsService: typeof createCreditsService;
  removePlaidConnectionsForUser: typeof removePlaidConnectionsForUser;
  getSubscriptionFromPaddle: typeof getSubscriptionFromPaddle;
}

export const defaultSubscriptionLifecycleDeps: SubscriptionLifecycleDeps = {
  createSubscriptionRepository,
  handlePremiumExpiration,
  createCreditsService,
  removePlaidConnectionsForUser,
  getSubscriptionFromPaddle,
};

// ============================================================================
// POLICY (pure)
// ============================================================================

/**
 * Decide how local subscription state should converge on what Paddle reports.
 *
 * DOWNGRADE-ONLY BY DEFAULT. A background sweep may end a subscription but
 * never start one, for two reasons:
 *
 *   - the upgrade direction is already covered, by stronger evidence: the
 *     transaction leg of the same job replays completed Paddle transactions
 *     through `processTransactionCompleted`, which upserts
 *     `{status:'active', tier:'premium'}`. Money changing hands is the fact
 *     that grants premium; a status read is not.
 *   - an entitlement this app revoked on purpose (an approved chargeback,
 *     D-068) must not be silently restored an hour later by a sweep that only
 *     sees Paddle still listing the subscription.
 *
 * `allowActivation` is therefore opt-in and reserved for evidence-backed
 * callers: a signed `chargeback_reverse` webhook means Paddle contested the
 * dispute successfully and the money came back, so premium is owed again.
 *
 * THE PENDING CANCELLATION CONVERGES IN BOTH DIRECTIONS (D-061), unlike the
 * entitlement. It is a display fact, not a grant: setting it takes premium
 * away from nobody and clearing it gives premium to nobody, so the
 * downgrade-only rule above does not apply to it. It needs its own path
 * precisely because it is the one user-visible money-surface field whose only
 * live writer is a single webhook - cancellation happens in Paddle's hosted
 * portal, so `subscription.updated` is the sole source, and it is the exact
 * webhook class D-059/D-060 exist because it gets dropped. Without this, one
 * lost webhook leaves a paying customer reading "Will cancel on <date>"
 * indefinitely, or a leaving customer reading "renewing", with nothing to
 * repair it. Whenever Paddle answers, its `scheduled_change` is the truth and
 * the sweep writes it - with the status write when there is one, alone
 * (`schedule`) when there is not.
 */
export function decideSubscriptionConvergence(params: {
  localStatus: string | null;
  /** The stored pending-cancellation flag, as read with `localStatus`. */
  localCancelAtPeriodEnd: boolean;
  /** Null when Paddle could not be read (outage, unknown id): do nothing. */
  paddleStatus: string | null;
  /**
   * `scheduled_change.action` as Paddle currently reports it, null when no
   * change is pending. Only meaningful when `paddleStatus` is non-null: the
   * two come from the same read.
   */
  paddleScheduledChangeAction: string | null;
  allowActivation: boolean;
}): SubscriptionConvergence {
  const { localStatus, paddleStatus, allowActivation } = params;

  if (!paddleStatus) {
    return { action: 'none', reason: 'paddle-state-unavailable' };
  }

  // Paddle answered, so its scheduled change is authoritative for this row.
  const cancelAtPeriodEnd =
    params.paddleScheduledChangeAction === PADDLE_SCHEDULED_CHANGE_CANCEL;

  /**
   * No status write is going to happen. Converge the pending cancellation on
   * its own if it disagrees, and only then: an equal flag would buy a wasted
   * write and an SSE event on every subscriber, every hour.
   */
  const scheduleOnly = (reason: string): SubscriptionConvergence =>
    cancelAtPeriodEnd === params.localCancelAtPeriodEnd
      ? { action: 'none', reason }
      : { action: 'schedule', cancelAtPeriodEnd };

  if (paddleStatus === localStatus) {
    return scheduleOnly('already-in-sync');
  }

  if (paddleStatus === PADDLE_CANCELED_STATUS) {
    // The flag is not carried: reaching the terminal status clears it in the
    // upsert itself (one rule for every caller), and Paddle reports no
    // scheduled change on a subscription that has already ended.
    return { action: 'cancel' };
  }

  if ((PADDLE_SUSPENDED_STATUSES as readonly string[]).includes(paddleStatus)) {
    return { action: 'record', status: paddleStatus, cancelAtPeriodEnd };
  }

  if ((PADDLE_ACTIVE_STATUSES as readonly string[]).includes(paddleStatus)) {
    return allowActivation
      ? { action: 'activate', status: paddleStatus, cancelAtPeriodEnd }
      : scheduleOnly('activation-comes-from-paid-transactions');
  }

  // An unrecognized status is not evidence of anything. Never guess with an
  // entitlement: leave local state alone and let the log carry the surprise.
  // The scheduled change is a separate, documented field, so it still
  // converges - a status vocabulary this app has not met yet says nothing
  // about whether the customer has asked to cancel.
  return scheduleOnly(`unknown-paddle-status:${paddleStatus}`);
}

// ============================================================================
// EFFECTS
// ============================================================================

/** Nothing happened: a guarded write found the row already moved on. */
const NOT_APPLIED: SubscriptionCancellationResult = {
  applied: false,
  creditsRevoked: 0,
  budgetsProcessed: 0,
  ownerDemotions: 0,
  sharesRevoked: 0,
  plaidRemoved: 0,
  plaidRetained: 0,
};

/**
 * The canonical consequence chain for a subscription that has ended.
 *
 * Order matters and mirrors the webhook path this was extracted from:
 * record the cancellation first (so any concurrent read already sees the
 * user as free), then the entitlement consequences. The secondary steps are
 * individually fault-tolerant: a failure in credit revocation or Plaid
 * teardown must not abandon the cancellation itself. The nightly
 * plaid-lapsed-reaper retries whatever the teardown left behind.
 *
 * The recording write is the GATE for everything after it. When `ctx.expect`
 * is set and the row no longer matches that snapshot, the write applies to no
 * row and the chain stops immediately: demoting budget owners, revoking
 * credits and tearing down Plaid on the strength of a stale decision would
 * dismantle a paying customer's account, and none of it is undone later.
 */
export async function applySubscriptionCanceled(
  ctx: SubscriptionUserContext,
  deps: SubscriptionLifecycleDeps = defaultSubscriptionLifecycleDeps,
): Promise<SubscriptionCancellationResult> {
  const { pgUserId, firebaseUid, userEmail, requestId } = ctx;

  const subscriptionRepo = deps.createSubscriptionRepository({
    correlationId: requestId,
  });
  const recorded = await subscriptionRepo.upsert(
    {
      user_id: pgUserId,
      status: PADDLE_CANCELED_STATUS,
      tier: 'free',
      // When this app wrote the subscription off. It is the clock a replayed
      // Paddle transaction is measured against, so money that predates the
      // ending cannot restore the entitlement an hour later (D-068); see
      // `SubscriptionWriteGuard.payment`. `premium_lapsed_at` cannot serve
      // alone: it deliberately keeps the FIRST lapse, so a row that was
      // already past_due would carry a clock older than the cancellation.
      canceledAt: new Date(),
    },
    ctx.expect,
  );

  if (ctx.expect && !recorded) {
    console.warn(
      `[${requestId}] Cancellation skipped: subscription moved since it was read`,
      { userId: pgUserId, expected: ctx.expect },
    );
    return NOT_APPLIED;
  }

  const expiration = await deps.handlePremiumExpiration(pgUserId, {});

  let creditsRevoked = 0;
  try {
    creditsRevoked = await deps
      .createCreditsService()
      .revokeCreditsOnSubscriptionCancel(pgUserId, firebaseUid, userEmail);
  } catch (error) {
    console.error(
      `[${requestId}] Failed to revoke credits for user ${pgUserId}:`,
      error,
    );
  }

  let plaidRemoved = 0;
  let plaidRetained = 0;
  try {
    // An item Plaid did not confirm as removed keeps its local row (D-013):
    // the encrypted access token is the only way to stop Plaid's per-item
    // billing, so deleting it during a Plaid outage would strand a billable
    // Item forever. The nightly reaper retries those rows immediately.
    const teardown = await deps.removePlaidConnectionsForUser(pgUserId, {
      keepOnRemoteFailure: true,
    });
    plaidRemoved = teardown.removed;
    plaidRetained = teardown.retained;
    for (const failure of teardown.failures) {
      console.warn(`[${requestId}] Plaid did not confirm removal: ${failure}`);
    }
  } catch (error) {
    console.error(
      `[${requestId}] Failed to disconnect Plaid for user ${pgUserId}:`,
      error,
    );
  }

  return {
    applied: true,
    creditsRevoked,
    budgetsProcessed: expiration.budgetsProcessed,
    ownerDemotions: expiration.ownerDemotions,
    sharesRevoked: expiration.sharesRevoked,
    plaidRemoved,
    plaidRetained,
  };
}

/**
 * Perform a decided convergence. Returns the action actually taken so callers
 * can count and log it.
 *
 * Every write here is conditioned on `ctx.expect` when the caller supplied
 * one, and reports `'none'` if it did not apply: the decision was made from a
 * snapshot, and a webhook that has since moved the row is newer evidence than
 * this sweep.
 */
export async function applySubscriptionConvergence(
  convergence: SubscriptionConvergence,
  ctx: SubscriptionUserContext,
  deps: SubscriptionLifecycleDeps = defaultSubscriptionLifecycleDeps,
): Promise<SubscriptionConvergence['action']> {
  switch (convergence.action) {
    case 'cancel': {
      const result = await applySubscriptionCanceled(ctx, deps);
      return result.applied ? 'cancel' : 'none';
    }

    case 'record': {
      // `past_due`/`paused` reset the tier to 'free', exactly as the
      // `subscription.updated` webhook does (`tier: status === 'active' ?
      // 'premium' : 'free'`) and as `transaction.payment_failed` does: the
      // sweep converges local state onto what the lost webhook would have
      // written, so it must not invent a third answer. Nothing is lost by it
      // - there is one paid plan, and `subscription.updated` sets the tier
      // back to 'premium' when Paddle's dunning recovers the payment.
      const repo = deps.createSubscriptionRepository({
        correlationId: ctx.requestId,
      });
      const written = await repo.upsert(
        {
          user_id: ctx.pgUserId,
          status: convergence.status,
          tier: 'free',
          // A suspended subscription can still be scheduled to cancel, so the
          // freshly-read answer rides along rather than being left stale.
          cancelAtPeriodEnd: convergence.cancelAtPeriodEnd,
        },
        ctx.expect,
      );
      return ctx.expect && !written ? 'none' : 'record';
    }

    case 'activate': {
      const repo = deps.createSubscriptionRepository({
        correlationId: ctx.requestId,
      });
      const written = await repo.upsert(
        {
          user_id: ctx.pgUserId,
          status: convergence.status,
          tier: 'premium',
          currentPeriodEnd: ctx.currentPeriodEnd ?? undefined,
          cancelAtPeriodEnd: convergence.cancelAtPeriodEnd,
        },
        ctx.expect,
      );
      return ctx.expect && !written ? 'none' : 'activate';
    }

    case 'schedule': {
      // Status is already right; only the pending cancellation is stale
      // (D-061). Written under the same guard as every other sweep write, so
      // a `subscription.updated` that landed since the Paddle read keeps the
      // row. Status and tier are deliberately not stated: an omitted field is
      // a no-op on an existing row, which is what makes this safe to issue
      // against a row the sweep has no authority to move.
      const repo = deps.createSubscriptionRepository({
        correlationId: ctx.requestId,
      });
      const written = await repo.upsert(
        {
          user_id: ctx.pgUserId,
          cancelAtPeriodEnd: convergence.cancelAtPeriodEnd,
        },
        ctx.expect,
      );
      return ctx.expect && !written ? 'none' : 'schedule';
    }

    default:
      return 'none';
  }
}

/**
 * Re-read one subscription from Paddle and converge local state onto it.
 * Used by the hourly sweep (downgrade-only) and by the chargeback-reversal
 * path (`allowActivation`).
 *
 * "Local state" is status/tier/period AND the pending-cancellation flag
 * (D-061): the Paddle read already returns `scheduled_change`, and this is the
 * function that turns it into a stored fact, so a `subscription.updated` that
 * never arrived is repaired within an hour instead of never.
 *
 * The local row AS READ (`localSubscriptionId`, `localStatus`) becomes the
 * guard on the resulting write, so the write can only land on the same row
 * the decision was made about. The guard is built here rather than asked of
 * callers: every caller reads the row first and then spends a network
 * round-trip before writing, so forgetting it would always be a bug.
 */
export async function reconcileSubscriptionWithPaddle(
  params: {
    /** The Paddle subscription to re-read. */
    paddleSubscriptionId: string;
    /** Local status as read: half of the write guard. */
    localStatus: string | null;
    /**
     * The stored pending-cancellation flag as read (D-061). Required rather
     * than optional: it is the only signal that tells this function whether
     * Paddle's `scheduled_change` still agrees with the row, and a caller that
     * silently omitted it would reinstate the "no reconciliation path at all"
     * hole this parameter exists to close.
     */
    localCancelAtPeriodEnd: boolean;
    /**
     * Local `subscription_id` as read, the other half of the guard. Defaults
     * to `paddleSubscriptionId` (the sweep reads and re-checks the same id).
     * A chargeback matched by CUSTOMER id passes the row's own value, which
     * may be null: an unknown local id constrains nothing, rather than
     * guarding against an id the row never held.
     */
    localSubscriptionId?: string | null;
    allowActivation: boolean;
  } & Omit<
    SubscriptionUserContext,
    'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'expect'
  >,
  deps: SubscriptionLifecycleDeps = defaultSubscriptionLifecycleDeps,
): Promise<SubscriptionConvergence['action']> {
  const remote = await deps.getSubscriptionFromPaddle(
    params.paddleSubscriptionId,
  );

  const convergence = decideSubscriptionConvergence({
    localStatus: params.localStatus,
    localCancelAtPeriodEnd: params.localCancelAtPeriodEnd,
    paddleStatus: remote?.status ?? null,
    paddleScheduledChangeAction: remote?.scheduledChange?.action ?? null,
    allowActivation: params.allowActivation,
  });

  return applySubscriptionConvergence(
    convergence,
    {
      ...params,
      currentPeriodEnd: remote?.currentPeriodEnd ?? null,
      expect: {
        paddleSubscriptionId:
          params.localSubscriptionId === undefined
            ? params.paddleSubscriptionId
            : params.localSubscriptionId,
        status: params.localStatus,
      },
    },
    deps,
  );
}

// ============================================================================
// ADJUSTMENTS (refunds, chargebacks)
// ============================================================================

/**
 * Paddle adjustment `action` values, verified 2026-08-09 against
 * https://developer.paddle.com/api-reference/adjustments/list-adjustments :
 *
 *   credit / refund              - money returned by us or by Paddle
 *   chargeback                   - "Automatically created by Paddle when a
 *                                  customer successfully disputes a charge"
 *   chargeback_reverse           - "Automatically created by Paddle when
 *                                  Paddle contests a chargeback successfully"
 *   chargeback_warning           - warning of an UPCOMING chargeback
 *   chargeback_warning_reverse   - that warning withdrawn
 *   credit_reverse               - a credit reversed
 *
 * Only `chargeback` means the money is gone.
 */
export const ADJUSTMENT_ACTION_CHARGEBACK = 'chargeback';
export const ADJUSTMENT_ACTION_CHARGEBACK_REVERSE = 'chargeback_reverse';

export interface PaddleSubscriptionAdjustment {
  id?: string;
  action?: string;
  status?: string;
  subscription_id?: string | null;
  customer_id?: string | null;
  transaction_id?: string | null;
}

/**
 * Entitlement consequences of an APPROVED adjustment that is tied to a
 * subscription (defect D-068).
 *
 *   chargeback         -> the customer took the payment back, so the service
 *                         it bought ends now: the full cancellation chain.
 *                         Paddle is not consulted, because the money is gone
 *                         whatever Paddle still lists the subscription as.
 *   chargeback_reverse -> Paddle won the dispute and the money came back, so
 *                         re-read Paddle and converge, activation allowed.
 *                         Without this the chargeback fix would strand a
 *                         paying customer on the free tier.
 *   anything else      -> no entitlement change. A `chargeback_warning` is a
 *                         warning, not a loss; a subscription REFUND is
 *                         merchant-approved goodwill and arrives with its own
 *                         cancellation webhook when it is meant to end the
 *                         plan.
 *
 * Either way the adjustment only governs the subscription it NAMES: if the row
 * has since moved to a different Paddle subscription id, a redelivered
 * adjustment is about a plan the customer has replaced and nothing is applied.
 *
 * Callers must have already checked `status === 'approved'`.
 */
export async function applySubscriptionAdjustment(
  params: {
    adjustment: PaddleSubscriptionAdjustment;
    requestId: string;
  },
  deps: SubscriptionLifecycleDeps = defaultSubscriptionLifecycleDeps,
): Promise<SubscriptionAdjustmentOutcome> {
  const { adjustment, requestId } = params;
  const action = adjustment.action ?? '';

  if (
    action !== ADJUSTMENT_ACTION_CHARGEBACK &&
    action !== ADJUSTMENT_ACTION_CHARGEBACK_REVERSE
  ) {
    return { handled: 'ignored', reason: `no-entitlement-change:${action}` };
  }

  const repo = deps.createSubscriptionRepository({ correlationId: requestId });
  const row: PaddleSubscriptionRow | null = await repo.findByPaddleIds({
    subscriptionId: adjustment.subscription_id ?? null,
    customerId: adjustment.customer_id ?? null,
  });

  if (!row) {
    console.error(
      `[${requestId}] No local subscription for Paddle adjustment`,
      {
        adjustmentId: adjustment.id,
        subscriptionId: adjustment.subscription_id,
        action,
      },
    );
    return { handled: 'ignored', reason: 'user-not-found' };
  }

  // An adjustment only governs the subscription it names. Paddle delivers
  // webhooks AT LEAST once and can redeliver much later (this route answers
  // 500 on a throw, so a handler that failed mid-chain is retried), and a
  // customer who resubscribes gets a NEW Paddle subscription id. Acting on a
  // superseded id would run the cancellation chain against the subscription
  // they are currently paying for: owner demotions, credit revocation and
  // every Plaid connection removed, none of it reversible.
  if (
    adjustment.subscription_id &&
    row.paddleSubscriptionId &&
    adjustment.subscription_id !== row.paddleSubscriptionId
  ) {
    console.warn(
      `[${requestId}] Adjustment names a subscription this user has replaced; no entitlement change`,
      {
        adjustmentId: adjustment.id,
        action,
        adjustmentSubscriptionId: adjustment.subscription_id,
        localSubscriptionId: row.paddleSubscriptionId,
      },
    );
    return { handled: 'ignored', reason: 'superseded-subscription' };
  }

  const identity = {
    pgUserId: row.pgUserId,
    firebaseUid: row.firebaseUid,
    userEmail: row.email,
    requestId,
  };

  if (action === ADJUSTMENT_ACTION_CHARGEBACK) {
    const cancellation = await applySubscriptionCanceled(
      {
        ...identity,
        // This path decided from a row it read a moment ago, so it writes
        // under the same guard the sweep does (the module header's rule,
        // which this branch used to be the one exception to). A
        // `subscription.*` webhook that landed in between is newer evidence
        // and keeps the row; the chain then runs NO consequence.
        expect: {
          paddleSubscriptionId: row.paddleSubscriptionId,
          status: row.status,
        },
      },
      deps,
    );
    if (!cancellation.applied) {
      return { handled: 'ignored', reason: 'subscription-moved' };
    }
    return { handled: 'canceled', pgUserId: row.pgUserId };
  }

  // The adjustment's own subscription id is Paddle's authoritative reference
  // for the reversal; the stored one is the fallback for a row matched by
  // customer id (a `subscription.created` webhook that never landed leaves
  // `subscription_id` null while `transaction.completed` still stored the
  // customer).
  const paddleSubscriptionId =
    adjustment.subscription_id || row.paddleSubscriptionId;
  if (!paddleSubscriptionId) {
    return { handled: 'ignored', reason: 'no-paddle-subscription-id' };
  }

  const converged = await reconcileSubscriptionWithPaddle(
    {
      ...identity,
      paddleSubscriptionId,
      localStatus: row.status,
      localCancelAtPeriodEnd: row.cancelAtPeriodEnd,
      localSubscriptionId: row.paddleSubscriptionId,
      allowActivation: true,
    },
    deps,
  );
  return {
    handled: 'converged',
    pgUserId: row.pgUserId,
    convergence: converged,
  };
}
