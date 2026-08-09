/**
 * Subscription lifecycle service (defects D-059, D-068, D-061).
 *
 * The policy half (`decideSubscriptionConvergence`) is pure, so the whole
 * decision matrix is pinned directly - including the three rules that carry
 * real money or a real money-surface claim:
 *
 *   - a background sweep may END a subscription but never START one, so an
 *     entitlement revoked on purpose (an approved chargeback) cannot be
 *     silently restored an hour later;
 *   - a Paddle read that failed is not evidence of anything, so it changes
 *     nothing;
 *   - the pending cancellation is the exception to the first rule and
 *     converges in BOTH directions (D-061). It grants no entitlement either
 *     way, and it is the one user-visible field whose only other writer is a
 *     single droppable webhook, so without this it had no repair path at all.
 *
 * The effect half is driven through injected collaborators (no process-global
 * `mock.module`, the D-034/D-035 hazard class), which lets the tests assert
 * the exact consequence chain a cancellation must run and prove that a
 * failure in a secondary step never abandons the cancellation itself.
 */

import {
  describe,
  it,
  expect,
  mock,
  spyOn,
  beforeEach,
  afterEach,
} from 'bun:test';
import {
  applySubscriptionAdjustment,
  applySubscriptionCanceled,
  applySubscriptionConvergence,
  decideSubscriptionConvergence,
  reconcileSubscriptionWithPaddle,
  type SubscriptionLifecycleDeps,
} from '../subscription-lifecycle.service';
import type {
  PaddleSubscriptionRow,
  SubscriptionWriteGuard,
} from '../../repositories/subscription.repository';

let consoleLogSpy: ReturnType<typeof spyOn>;
let consoleWarnSpy: ReturnType<typeof spyOn>;
let consoleErrorSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  consoleLogSpy = spyOn(console, 'log').mockImplementation(() => {});
  consoleWarnSpy = spyOn(console, 'warn').mockImplementation(() => {});
  consoleErrorSpy = spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  consoleLogSpy.mockRestore();
  consoleWarnSpy.mockRestore();
  consoleErrorSpy.mockRestore();
});

const CTX = {
  pgUserId: 'user-1',
  firebaseUid: 'fb-1',
  userEmail: 'a@example.com',
  requestId: 'req-1',
};

/** The row as the DATABASE holds it when a write actually lands. */
interface StoredRow {
  subscription_id: string | null;
  status: string | null;
}

interface Harness {
  deps: SubscriptionLifecycleDeps;
  /** Writes that were APPLIED (a guarded write that missed is not here). */
  upserts: Array<Record<string, unknown>>;
  /** Every write ATTEMPTED, with the guard it carried. */
  attempts: Array<{
    data: Record<string, unknown>;
    guard?: SubscriptionWriteGuard;
  }>;
  expirationCalls: string[];
  revokeCalls: Array<[string, string, string]>;
  teardownCalls: string[];
  paddleLookups: string[];
  findByPaddleIdsCalls: Array<Record<string, unknown>>;
}

function harness(
  overrides: {
    paddleSubscription?: {
      status: string;
      currentPeriodEnd?: Date | null;
      /** `scheduled_change.action`, exactly as the Paddle client returns it. */
      scheduledChangeAction?: string | null;
    } | null;
    row?: PaddleSubscriptionRow | null;
    revokeThrows?: boolean;
    teardownThrows?: boolean;
    revoked?: number;
    /**
     * What the row looks like at WRITE time, which is not necessarily what
     * the caller read: this is how a webhook landing mid-sweep is simulated.
     * `undefined` means "still matches whatever guard arrives" (the ordinary
     * case); `null` means the row is gone.
     */
    storedRow?: StoredRow | null;
  } = {},
): Harness {
  const upserts: Array<Record<string, unknown>> = [];
  const attempts: Array<{
    data: Record<string, unknown>;
    guard?: SubscriptionWriteGuard;
  }> = [];
  const expirationCalls: string[] = [];
  const revokeCalls: Array<[string, string, string]> = [];
  const teardownCalls: string[] = [];
  const paddleLookups: string[] = [];
  const findByPaddleIdsCalls: Array<Record<string, unknown>> = [];

  /**
   * Mirrors the repository's guarded write: the statement's WHERE either
   * matches the row that is there NOW or the write applies to no row.
   */
  const guardMatches = (guard?: SubscriptionWriteGuard): boolean => {
    if (!guard) return true;
    if (overrides.storedRow === undefined) return true;
    const stored = overrides.storedRow;
    if (!stored) return false;
    if (
      guard.paddleSubscriptionId != null &&
      stored.subscription_id !== guard.paddleSubscriptionId
    ) {
      return false;
    }
    return !(guard.status != null && stored.status !== guard.status);
  };

  const deps = {
    createSubscriptionRepository: mock(() => ({
      upsert: async (
        data: Record<string, unknown>,
        guard?: SubscriptionWriteGuard,
      ) => {
        attempts.push({ data, guard });
        if (!guardMatches(guard)) return null;
        upserts.push(data);
        // A landed write always returns the row; only a guard miss is null.
        return { id: 'sub-row-1', ...data };
      },
      findByPaddleIds: async (params: Record<string, unknown>) => {
        findByPaddleIdsCalls.push(params);
        return overrides.row === undefined ? null : overrides.row;
      },
    })),
    handlePremiumExpiration: mock(async (pgUserId: string) => {
      expirationCalls.push(pgUserId);
      return {
        budgetsProcessed: 2,
        ownerDemotions: 1,
        sharesRevoked: 3,
        errors: [],
      };
    }),
    createCreditsService: mock(() => ({
      revokeCreditsOnSubscriptionCancel: async (
        pgUserId: string,
        firebaseUid: string,
        email: string,
      ) => {
        revokeCalls.push([pgUserId, firebaseUid, email]);
        if (overrides.revokeThrows) throw new Error('credits down');
        return overrides.revoked ?? 42;
      },
    })),
    removePlaidConnectionsForUser: mock(async (pgUserId: string) => {
      teardownCalls.push(pgUserId);
      if (overrides.teardownThrows) throw new Error('plaid down');
      return { removed: 2, retained: 1, failures: ['item_x'] };
    }),
    getSubscriptionFromPaddle: mock(async (subscriptionId: string) => {
      paddleLookups.push(subscriptionId);
      const remote = overrides.paddleSubscription;
      return remote
        ? {
            status: remote.status,
            currentPeriodEnd: remote.currentPeriodEnd ?? null,
            scheduledChange: remote.scheduledChangeAction
              ? {
                  action: remote.scheduledChangeAction,
                  effectiveAt: '2026-09-01T00:00:00.000Z',
                }
              : null,
          }
        : null;
    }),
  } as unknown as SubscriptionLifecycleDeps;

  return {
    deps,
    upserts,
    attempts,
    expirationCalls,
    revokeCalls,
    teardownCalls,
    paddleLookups,
    findByPaddleIdsCalls,
  };
}

// ============================================================================
// POLICY
// ============================================================================

describe('decideSubscriptionConvergence', () => {
  /**
   * The state of a row nobody has scheduled a cancellation on, which is every
   * case except the D-061 block at the bottom of this describe.
   */
  const NO_PENDING_CANCEL = {
    localCancelAtPeriodEnd: false,
    paddleScheduledChangeAction: null,
  };

  it('does nothing when Paddle could not be read', () => {
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'active',
        paddleStatus: null,
        allowActivation: true,
      }),
    ).toEqual({ action: 'none', reason: 'paddle-state-unavailable' });
  });

  it('does nothing when local already matches Paddle', () => {
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'active',
        paddleStatus: 'active',
        allowActivation: false,
      }),
    ).toEqual({ action: 'none', reason: 'already-in-sync' });
  });

  it('cancels when Paddle says canceled (the lost subscription.canceled, D-059)', () => {
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'active',
        paddleStatus: 'canceled',
        allowActivation: false,
      }),
    ).toEqual({ action: 'cancel' });
  });

  it.each([['past_due'], ['paused']])(
    'records %s without running the cancellation chain',
    (status) => {
      expect(
        decideSubscriptionConvergence({
          ...NO_PENDING_CANCEL,
          localStatus: 'active',
          paddleStatus: status,
          allowActivation: false,
        }),
      ).toEqual({ action: 'record', status, cancelAtPeriodEnd: false });
    },
  );

  it.each([['active'], ['trialing']])(
    'refuses to grant premium from a sweep when Paddle says %s',
    (status) => {
      expect(
        decideSubscriptionConvergence({
          ...NO_PENDING_CANCEL,
          localStatus: 'past_due',
          paddleStatus: status,
          allowActivation: false,
        }),
      ).toEqual({
        action: 'none',
        reason: 'activation-comes-from-paid-transactions',
      });
    },
  );

  it('never resurrects an entitlement revoked by a chargeback', () => {
    // The exact interaction D-068 could otherwise re-open: the hourly sweep
    // sees Paddle still listing the subscription and hands premium back.
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'canceled',
        paddleStatus: 'active',
        allowActivation: false,
      }).action,
    ).toBe('none');
  });

  it('activates only for an evidence-backed caller (chargeback reversal)', () => {
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'canceled',
        paddleStatus: 'active',
        allowActivation: true,
      }),
    ).toEqual({
      action: 'activate',
      status: 'active',
      cancelAtPeriodEnd: false,
    });
  });

  it('leaves an unrecognized Paddle status alone rather than guessing', () => {
    expect(
      decideSubscriptionConvergence({
        ...NO_PENDING_CANCEL,
        localStatus: 'active',
        paddleStatus: 'something_new',
        allowActivation: true,
      }),
    ).toEqual({
      action: 'none',
      reason: 'unknown-paddle-status:something_new',
    });
  });

  // ==========================================================================
  // The pending cancellation has its own convergence (D-061)
  // ==========================================================================
  //
  // `subscription.updated` is the only OTHER writer of this flag, and it is
  // exactly the webhook class D-059/D-060 exist because it gets dropped. The
  // decisive case is the one the status rules cannot see: Paddle and local
  // agree that the subscription is `active`, and disagree only about whether
  // the customer has asked to end it.

  it('writes the pending cancellation when only that disagrees', () => {
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        paddleStatus: 'active',
        paddleScheduledChangeAction: 'cancel',
        allowActivation: false,
      }),
    ).toEqual({ action: 'schedule', cancelAtPeriodEnd: true });
  });

  it('clears a pending cancellation Paddle no longer reports', () => {
    // The removal webhook is as droppable as the creation one, and leaving
    // this stale tells a paying customer their plan is about to end.
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        paddleStatus: 'active',
        paddleScheduledChangeAction: null,
        allowActivation: false,
      }),
    ).toEqual({ action: 'schedule', cancelAtPeriodEnd: false });
  });

  it('writes nothing when the stored flag already matches Paddle', () => {
    // Otherwise every subscriber mid-cancellation would take a write and an
    // SSE event every hour, for no change.
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        paddleStatus: 'active',
        paddleScheduledChangeAction: 'cancel',
        allowActivation: false,
      }),
    ).toEqual({ action: 'none', reason: 'already-in-sync' });
  });

  it.each([['pause'], ['resume']])(
    'ignores a scheduled %s: only a cancel sets the flag',
    (action) => {
      expect(
        decideSubscriptionConvergence({
          localStatus: 'active',
          localCancelAtPeriodEnd: true,
          paddleStatus: 'active',
          paddleScheduledChangeAction: action,
          allowActivation: false,
        }),
      ).toEqual({ action: 'schedule', cancelAtPeriodEnd: false });
    },
  );

  it('carries the flag along with a status write instead of issuing two', () => {
    // Both writes are addressed by the same guard, so a second statement
    // issued after the first changed `status` would miss its own guard.
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        paddleStatus: 'past_due',
        paddleScheduledChangeAction: 'cancel',
        allowActivation: false,
      }),
    ).toEqual({
      action: 'record',
      status: 'past_due',
      cancelAtPeriodEnd: true,
    });

    expect(
      decideSubscriptionConvergence({
        localStatus: 'canceled',
        localCancelAtPeriodEnd: false,
        paddleStatus: 'active',
        paddleScheduledChangeAction: 'cancel',
        allowActivation: true,
      }),
    ).toEqual({
      action: 'activate',
      status: 'active',
      cancelAtPeriodEnd: true,
    });
  });

  it('converges the flag even when the sweep may not touch the entitlement', () => {
    // Activation is refused (the sweep never grants premium) and the status
    // vocabulary is unknown - neither says anything about whether the
    // customer asked to cancel, so the flag still converges.
    expect(
      decideSubscriptionConvergence({
        localStatus: 'past_due',
        localCancelAtPeriodEnd: false,
        paddleStatus: 'active',
        paddleScheduledChangeAction: 'cancel',
        allowActivation: false,
      }),
    ).toEqual({ action: 'schedule', cancelAtPeriodEnd: true });

    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        paddleStatus: 'something_new',
        paddleScheduledChangeAction: null,
        allowActivation: false,
      }),
    ).toEqual({ action: 'schedule', cancelAtPeriodEnd: false });
  });

  it('never writes the flag on a Paddle read that failed', () => {
    // An unreadable subscription is not "no scheduled change".
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        paddleStatus: null,
        paddleScheduledChangeAction: null,
        allowActivation: false,
      }),
    ).toEqual({ action: 'none', reason: 'paddle-state-unavailable' });
  });

  it('leaves the terminal cancellation to clear the flag', () => {
    // Nothing is "scheduled" once it has happened, and the upsert clears it
    // on the terminal status for every caller at once.
    expect(
      decideSubscriptionConvergence({
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        paddleStatus: 'canceled',
        paddleScheduledChangeAction: null,
        allowActivation: false,
      }),
    ).toEqual({ action: 'cancel' });
  });
});

// ============================================================================
// CANCELLATION CHAIN
// ============================================================================

describe('applySubscriptionCanceled', () => {
  it('records the cancellation, then runs every entitlement consequence', async () => {
    const h = harness();

    const result = await applySubscriptionCanceled(CTX, h.deps);

    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0]).toMatchObject({
      user_id: 'user-1',
      status: 'canceled',
      tier: 'free',
    });
    // The moment this app wrote the subscription off. A replayed Paddle
    // transaction is measured against it, so money that predates the ending
    // cannot buy the entitlement back an hour later (D-068).
    expect(h.upserts[0].canceledAt).toBeInstanceOf(Date);
    expect(h.expirationCalls).toEqual(['user-1']);
    expect(h.revokeCalls).toEqual([['user-1', 'fb-1', 'a@example.com']]);
    expect(h.teardownCalls).toEqual(['user-1']);
    expect(result).toEqual({
      applied: true,
      creditsRevoked: 42,
      budgetsProcessed: 2,
      ownerDemotions: 1,
      sharesRevoked: 3,
      plaidRemoved: 2,
      plaidRetained: 1,
    });
    // A webhook holds present-tense authority: it writes unconditionally.
    expect(h.attempts[0].guard).toBeUndefined();
  });

  it('keeps the cancellation when credit revocation fails', async () => {
    const h = harness({ revokeThrows: true });

    const result = await applySubscriptionCanceled(CTX, h.deps);

    expect(h.upserts).toHaveLength(1);
    expect(result.creditsRevoked).toBe(0);
    // Plaid teardown still runs: one broken secondary step must not strand
    // billable Plaid Items on a canceled subscription.
    expect(h.teardownCalls).toEqual(['user-1']);
  });

  it('keeps the cancellation when the Plaid teardown fails', async () => {
    const h = harness({ teardownThrows: true });

    const result = await applySubscriptionCanceled(CTX, h.deps);

    expect(h.upserts).toHaveLength(1);
    expect(result.creditsRevoked).toBe(42);
    expect(result.plaidRemoved).toBe(0);
    expect(result.plaidRetained).toBe(0);
  });

  // ==========================================================================
  // GUARDED WRITES: the sweep decides from a snapshot and writes much later
  // ==========================================================================

  it('runs NO consequence when the row moved on since it was read', async () => {
    // The user canceled sub_A and immediately resubscribed on sub_B (Paddle
    // Billing mints a new id; a canceled subscription cannot be reactivated).
    // A decision made about sub_A must not dismantle the account they are
    // paying for: none of demotion, credit revocation or Plaid teardown is
    // reversible.
    const h = harness({
      storedRow: { subscription_id: 'sub_B', status: 'active' },
    });

    const result = await applySubscriptionCanceled(
      {
        ...CTX,
        expect: { paddleSubscriptionId: 'sub_A', status: 'active' },
      },
      h.deps,
    );

    expect(result.applied).toBe(false);
    expect(h.upserts).toEqual([]);
    expect(h.expirationCalls).toEqual([]);
    expect(h.revokeCalls).toEqual([]);
    expect(h.teardownCalls).toEqual([]);
    expect(consoleWarnSpy).toHaveBeenCalled();
  });

  it('runs NO consequence when the status moved on since it was read', async () => {
    // Same row, but a `transaction.completed` re-activated it in between.
    const h = harness({
      storedRow: { subscription_id: 'sub_A', status: 'active' },
    });

    const result = await applySubscriptionCanceled(
      {
        ...CTX,
        expect: { paddleSubscriptionId: 'sub_A', status: 'past_due' },
      },
      h.deps,
    );

    expect(result).toEqual({
      applied: false,
      creditsRevoked: 0,
      budgetsProcessed: 0,
      ownerDemotions: 0,
      sharesRevoked: 0,
      plaidRemoved: 0,
      plaidRetained: 0,
    });
    expect(h.expirationCalls).toEqual([]);
  });

  it('still cancels when the row is exactly as it was read', async () => {
    const h = harness({
      storedRow: { subscription_id: 'sub_A', status: 'active' },
    });

    const result = await applySubscriptionCanceled(
      {
        ...CTX,
        expect: { paddleSubscriptionId: 'sub_A', status: 'active' },
      },
      h.deps,
    );

    expect(result.applied).toBe(true);
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0]).toMatchObject({
      user_id: 'user-1',
      status: 'canceled',
      tier: 'free',
    });
    expect(h.teardownCalls).toEqual(['user-1']);
  });
});

// ============================================================================
// CONVERGENCE EFFECTS
// ============================================================================

describe('applySubscriptionConvergence', () => {
  it('runs the full cancellation chain for a cancel', async () => {
    const h = harness();

    const action = await applySubscriptionConvergence(
      { action: 'cancel' },
      CTX,
      h.deps,
    );

    expect(action).toBe('cancel');
    expect(h.expirationCalls).toEqual(['user-1']);
  });

  it('writes the same {suspended, free} state the lost webhook would have', async () => {
    // `subscription.updated` writes `tier: status === 'active' ? 'premium' :
    // 'free'`, so converging onto a missed one must write 'free' too, not a
    // third answer only this path produces.
    const h = harness();

    const action = await applySubscriptionConvergence(
      { action: 'record', status: 'past_due', cancelAtPeriodEnd: false },
      CTX,
      h.deps,
    );

    expect(action).toBe('record');
    expect(h.upserts).toEqual([
      {
        user_id: 'user-1',
        status: 'past_due',
        tier: 'free',
        cancelAtPeriodEnd: false,
      },
    ]);
    expect(h.expirationCalls).toEqual([]);
  });

  it.each([
    ['cancel', { action: 'cancel' } as const],
    [
      'record',
      {
        action: 'record',
        status: 'past_due',
        cancelAtPeriodEnd: false,
      } as const,
    ],
    [
      'activate',
      {
        action: 'activate',
        status: 'active',
        cancelAtPeriodEnd: false,
      } as const,
    ],
    ['schedule', { action: 'schedule', cancelAtPeriodEnd: true } as const],
  ])(
    'reports none for a %s whose row moved between the read and the write',
    async (_name, convergence) => {
      const h = harness({
        storedRow: { subscription_id: 'sub_B', status: 'active' },
      });

      const action = await applySubscriptionConvergence(
        convergence,
        { ...CTX, expect: { paddleSubscriptionId: 'sub_A', status: 'active' } },
        h.deps,
      );

      expect(action).toBe('none');
      expect(h.upserts).toEqual([]);
      expect(h.expirationCalls).toEqual([]);
    },
  );

  it('restores premium with the billing period on an activation', async () => {
    const h = harness();
    const periodEnd = new Date('2026-09-01T00:00:00.000Z');

    const action = await applySubscriptionConvergence(
      { action: 'activate', status: 'active', cancelAtPeriodEnd: false },
      { ...CTX, currentPeriodEnd: periodEnd },
      h.deps,
    );

    expect(action).toBe('activate');
    expect(h.upserts).toEqual([
      {
        user_id: 'user-1',
        status: 'active',
        tier: 'premium',
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
      },
    ]);
  });

  it('writes ONLY the pending cancellation for a schedule (D-061)', async () => {
    // Status and tier are deliberately absent: an omitted field is a no-op on
    // an existing row, which is what makes this write safe to issue against a
    // row whose entitlement the sweep has no authority to move.
    const h = harness();

    const action = await applySubscriptionConvergence(
      { action: 'schedule', cancelAtPeriodEnd: true },
      CTX,
      h.deps,
    );

    expect(action).toBe('schedule');
    expect(h.upserts).toEqual([{ user_id: 'user-1', cancelAtPeriodEnd: true }]);
    expect(h.expirationCalls).toEqual([]);
  });

  it('clears the pending cancellation through the same path', async () => {
    const h = harness();

    const action = await applySubscriptionConvergence(
      { action: 'schedule', cancelAtPeriodEnd: false },
      CTX,
      h.deps,
    );

    expect(action).toBe('schedule');
    expect(h.upserts).toEqual([
      { user_id: 'user-1', cancelAtPeriodEnd: false },
    ]);
  });

  it('writes nothing at all for a no-op decision', async () => {
    const h = harness();

    const action = await applySubscriptionConvergence(
      { action: 'none', reason: 'already-in-sync' },
      CTX,
      h.deps,
    );

    expect(action).toBe('none');
    expect(h.upserts).toEqual([]);
    expect(h.expirationCalls).toEqual([]);
  });
});

describe('reconcileSubscriptionWithPaddle', () => {
  it('converges a locally-active row that Paddle has canceled', async () => {
    const h = harness({ paddleSubscription: { status: 'canceled' } });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('cancel');
    expect(h.paddleLookups).toEqual(['sub_1']);
    expect(h.expirationCalls).toEqual(['user-1']);
    // The write is addressed to the exact row the Paddle read was about.
    expect(h.attempts[0].guard).toEqual({
      paddleSubscriptionId: 'sub_1',
      status: 'active',
    });
  });

  it('cancels nothing when the user resubscribed while the sweep was working (D-059 hazard)', async () => {
    // The whole failure the guard exists for, end to end: the sweep snapshots
    // {sub_A, active}, Paddle confirms sub_A is canceled, and by the time the
    // write runs a `transaction.completed` has already moved the row onto the
    // new subscription the user is paying for.
    const h = harness({
      paddleSubscription: { status: 'canceled' },
      storedRow: { subscription_id: 'sub_B', status: 'active' },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_A',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('none');
    expect(h.upserts).toEqual([]);
    expect(h.expirationCalls).toEqual([]);
    expect(h.revokeCalls).toEqual([]);
    expect(h.teardownCalls).toEqual([]);
  });

  it('guards on the LOCAL subscription id when it differs from the one read', async () => {
    // A chargeback reversal resolved by customer id: the local row has no
    // subscription id, so guarding on the adjustment's id would match nothing
    // and silently skip a write the customer is owed.
    const h = harness({
      paddleSubscription: { status: 'active' },
      storedRow: { subscription_id: null, status: 'canceled' },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_from_adjustment',
        localStatus: 'canceled',
        localCancelAtPeriodEnd: false,
        localSubscriptionId: null,
        allowActivation: true,
      },
      h.deps,
    );

    expect(action).toBe('activate');
    expect(h.attempts[0].guard).toEqual({
      paddleSubscriptionId: null,
      status: 'canceled',
    });
  });

  it('changes nothing when Paddle cannot be read', async () => {
    const h = harness({ paddleSubscription: null });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('none');
    expect(h.upserts).toEqual([]);
  });

  it('passes Paddle’s billing period through when reactivating', async () => {
    const periodEnd = new Date('2026-10-01T00:00:00.000Z');
    const h = harness({
      paddleSubscription: { status: 'active', currentPeriodEnd: periodEnd },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'canceled',
        localCancelAtPeriodEnd: false,
        allowActivation: true,
      },
      h.deps,
    );

    expect(action).toBe('activate');
    expect(h.upserts[0]).toMatchObject({ currentPeriodEnd: periodEnd });
  });

  it('repairs a pending cancellation whose webhook never arrived (D-061)', async () => {
    // Paddle and local agree the subscription is active, so before this the
    // sweep returned `already-in-sync` and wrote nothing at all - the flag had
    // no reconciliation path, and its only writer is a droppable webhook.
    const h = harness({
      paddleSubscription: { status: 'active', scheduledChangeAction: 'cancel' },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('schedule');
    expect(h.upserts).toEqual([{ user_id: 'user-1', cancelAtPeriodEnd: true }]);
    // Still addressed to the exact row the Paddle read was about.
    expect(h.attempts[0].guard).toEqual({
      paddleSubscriptionId: 'sub_1',
      status: 'active',
    });
    // A display fact, not an entitlement: nothing else ran.
    expect(h.expirationCalls).toEqual([]);
    expect(h.revokeCalls).toEqual([]);
  });

  it('clears a pending cancellation whose removal webhook never arrived', async () => {
    const h = harness({
      paddleSubscription: { status: 'active', scheduledChangeAction: null },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: true,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('schedule');
    expect(h.upserts).toEqual([
      { user_id: 'user-1', cancelAtPeriodEnd: false },
    ]);
  });

  it('keeps the row when a webhook moved it since the Paddle read', async () => {
    // The same guard every other sweep write carries: a `subscription.updated`
    // that landed in between is newer evidence than this read.
    const h = harness({
      paddleSubscription: { status: 'active', scheduledChangeAction: 'cancel' },
      storedRow: { subscription_id: 'sub_B', status: 'active' },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_A',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('none');
    expect(h.upserts).toEqual([]);
  });

  it('carries the flag on the status write rather than issuing a second one', async () => {
    const h = harness({
      paddleSubscription: {
        status: 'past_due',
        scheduledChangeAction: 'cancel',
      },
    });

    const action = await reconcileSubscriptionWithPaddle(
      {
        ...CTX,
        paddleSubscriptionId: 'sub_1',
        localStatus: 'active',
        localCancelAtPeriodEnd: false,
        allowActivation: false,
      },
      h.deps,
    );

    expect(action).toBe('record');
    expect(h.upserts).toEqual([
      {
        user_id: 'user-1',
        status: 'past_due',
        tier: 'free',
        cancelAtPeriodEnd: true,
      },
    ]);
  });
});

// ============================================================================
// ADJUSTMENTS (D-068)
// ============================================================================

describe('applySubscriptionAdjustment (D-068)', () => {
  const ROW: PaddleSubscriptionRow = {
    rowId: '11111111-1111-1111-1111-111111111111',
    pgUserId: 'user-1',
    firebaseUid: 'fb-1',
    email: 'a@example.com',
    paddleSubscriptionId: 'sub_1',
    status: 'active',
    cancelAtPeriodEnd: false,
  };

  it('revokes premium on an approved chargeback', async () => {
    const h = harness({ row: ROW });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          id: 'adj_1',
          action: 'chargeback',
          status: 'approved',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({ handled: 'canceled', pgUserId: 'user-1' });
    expect(h.upserts[0]).toMatchObject({
      user_id: 'user-1',
      status: 'canceled',
      tier: 'free',
    });
    // The write is guarded on the row it was decided from, like every other
    // path that reads before it writes.
    expect(h.attempts[0].guard).toEqual({
      paddleSubscriptionId: 'sub_1',
      status: 'active',
    });
    expect(h.expirationCalls).toEqual(['user-1']);
    // The money is gone whatever Paddle still lists the subscription as, so
    // the chargeback path never waits on a Paddle read.
    expect(h.paddleLookups).toEqual([]);
  });

  it('applies nothing when the row moved to another subscription before the write', async () => {
    // Paddle delivers webhooks at least once and retries a handler that threw,
    // so an approved chargeback for sub_1 can arrive again after the customer
    // has resubscribed. Running the chain then would demote owners, revoke
    // credits and delete every Plaid connection on the plan they are paying
    // for now, and none of that is reversible.
    const h = harness({
      row: ROW,
      storedRow: { subscription_id: 'sub_2', status: 'active' },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          id: 'adj_redelivered',
          action: 'chargeback',
          status: 'approved',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'ignored',
      reason: 'subscription-moved',
    });
    expect(h.upserts).toEqual([]);
    expect(h.expirationCalls).toEqual([]);
    expect(h.revokeCalls).toEqual([]);
    expect(h.teardownCalls).toEqual([]);
  });

  it('ignores an adjustment that names a subscription the user has replaced', async () => {
    // The row was resolved by CUSTOMER id, because the adjustment's own
    // subscription is no longer the one on file. That adjustment is about a
    // plan this customer has already replaced, so it governs nothing here.
    const h = harness({ row: { ...ROW, paddleSubscriptionId: 'sub_2' } });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          id: 'adj_old_plan',
          action: 'chargeback',
          status: 'approved',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'ignored',
      reason: 'superseded-subscription',
    });
    expect(h.attempts).toEqual([]);
    expect(h.expirationCalls).toEqual([]);
    expect(h.revokeCalls).toEqual([]);
    expect(h.teardownCalls).toEqual([]);
  });

  it('does not converge a reversal that names a superseded subscription either', async () => {
    const h = harness({
      row: { ...ROW, paddleSubscriptionId: 'sub_2', status: 'active' },
      paddleSubscription: { status: 'canceled' },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: 'sub_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'ignored',
      reason: 'superseded-subscription',
    });
    expect(h.paddleLookups).toEqual([]);
  });

  it('restores premium when Paddle wins the dispute (chargeback_reverse)', async () => {
    const h = harness({
      row: { ...ROW, status: 'canceled' },
      paddleSubscription: { status: 'active' },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          id: 'adj_2',
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: 'sub_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'converged',
      pgUserId: 'user-1',
      convergence: 'activate',
    });
    expect(h.upserts[0]).toMatchObject({ tier: 'premium', status: 'active' });
  });

  it('leaves the user free when a reversal finds Paddle has canceled anyway', async () => {
    const h = harness({
      row: { ...ROW, status: 'canceled' },
      paddleSubscription: { status: 'canceled' },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: 'sub_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toMatchObject({ convergence: 'none' });
    expect(h.upserts).toEqual([]);
  });

  it.each([
    ['chargeback_warning'],
    ['chargeback_warning_reverse'],
    ['refund'],
    ['credit'],
    ['credit_reverse'],
  ])('changes no entitlement for a %s', async (action) => {
    const h = harness({ row: ROW });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: { action, status: 'approved', subscription_id: 'sub_1' },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'ignored',
      reason: `no-entitlement-change:${action}`,
    });
    expect(h.upserts).toEqual([]);
    // A warning must not even look the user up: nothing has been lost yet.
    expect(h.findByPaddleIdsCalls).toEqual([]);
  });

  it('looks the user up by subscription id, then customer id', async () => {
    const h = harness({ row: ROW });

    await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback',
          status: 'approved',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(h.findByPaddleIdsCalls).toEqual([
      { subscriptionId: 'sub_1', customerId: 'ctm_1' },
    ]);
  });

  it('takes no entitlement action when the subscription is unknown locally', async () => {
    const h = harness({ row: null });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback',
          status: 'approved',
          subscription_id: 'sub_unknown',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({ handled: 'ignored', reason: 'user-not-found' });
    expect(h.upserts).toEqual([]);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });

  it('falls back to the stored Paddle subscription id on a reversal', async () => {
    const h = harness({
      row: { ...ROW, status: 'past_due' },
      paddleSubscription: { status: 'active' },
    });

    await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: null,
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(h.paddleLookups).toEqual(['sub_1']);
  });

  it('restores premium for a row matched by customer id, whose local subscription id is null', async () => {
    // `transaction.completed` stored the customer but `subscription.created`
    // never landed, so the local row has no subscription id. The guard must
    // constrain on what the row actually holds, not on the adjustment's id,
    // or a customer who won their dispute would stay on free.
    const h = harness({
      row: { ...ROW, paddleSubscriptionId: null, status: 'canceled' },
      paddleSubscription: { status: 'active' },
      storedRow: { subscription_id: null, status: 'canceled' },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toMatchObject({ convergence: 'activate' });
    expect(h.upserts[0]).toMatchObject({ tier: 'premium', status: 'active' });
  });

  it('refuses a reversal it cannot address to any Paddle subscription', async () => {
    const h = harness({
      row: { ...ROW, paddleSubscriptionId: null },
    });

    const outcome = await applySubscriptionAdjustment(
      {
        adjustment: {
          action: 'chargeback_reverse',
          status: 'approved',
          subscription_id: null,
          customer_id: 'ctm_1',
        },
        requestId: 'req-1',
      },
      h.deps,
    );

    expect(outcome).toEqual({
      handled: 'ignored',
      reason: 'no-paddle-subscription-id',
    });
    expect(h.paddleLookups).toEqual([]);
  });
});
