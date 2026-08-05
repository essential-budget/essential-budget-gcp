/**
 * Account-deletion flow (D-009 audit, 2026-07-29): both external teardowns
 * must be CONFIRMED before any local data is deleted, because the cascade
 * destroys the only handles to them (the Paddle subscription id, the
 * encrypted Plaid access tokens). A refusal must leave everything intact for
 * a retry; a Firebase failure after the local delete is non-fatal.
 */

import { describe, expect, it, mock } from 'bun:test';
import {
  runAccountDeletion,
  type AccountDeletionDeps,
} from '../account-deletion.service';

const INPUT = { pgUserId: 'pg-1', firebaseUid: 'fb-1' };

function makeDeps(overrides: Partial<AccountDeletionDeps> = {}) {
  const deps = {
    findSubscription: mock(async () => ({
      subscriptionId: 'sub-1',
      source: 'paddle',
      status: 'active',
    })),
    cancelPaddle: mock(async () => ({ ok: true })),
    removePlaidConnections: mock(async () => ({
      removed: 2,
      retained: 0,
      failures: [] as string[],
    })),
    retainConsentRecords: mock(async () => undefined),
    deleteUserData: mock(async () => undefined),
    deleteFirebaseUser: mock(async () => undefined),
    log: mock(() => undefined),
    ...overrides,
  };
  return deps;
}

describe('runAccountDeletion', () => {
  it('cancels Paddle, disconnects Plaid, retains consent, then deletes data and Firebase, in order', async () => {
    const order: string[] = [];
    const deps = makeDeps({
      cancelPaddle: mock(async () => {
        order.push('paddle');
        return { ok: true };
      }),
      removePlaidConnections: mock(async () => {
        order.push('plaid');
        return { removed: 1, retained: 0, failures: [] };
      }),
      // Consent rows must be stamped BEFORE the user row goes: the FK
      // detaches user_id to NULL on deletion, and the email stamped here is
      // then the row's only identity (D-012).
      retainConsentRecords: mock(async () => {
        order.push('consent');
      }),
      deleteUserData: mock(async () => {
        order.push('data');
      }),
      deleteFirebaseUser: mock(async () => {
        order.push('firebase');
      }),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toEqual({ ok: true });
    expect(order).toEqual(['paddle', 'plaid', 'consent', 'data', 'firebase']);
  });

  it('refuses with PADDLE_CANCEL_FAILED and touches nothing else when the cancel fails', async () => {
    const deps = makeDeps({
      cancelPaddle: mock(async () => ({ ok: false })),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toMatchObject({
      ok: false,
      status: 503,
      code: 'PADDLE_CANCEL_FAILED',
    });
    expect(deps.removePlaidConnections).not.toHaveBeenCalled();
    expect(deps.retainConsentRecords).not.toHaveBeenCalled();
    expect(deps.deleteUserData).not.toHaveBeenCalled();
    expect(deps.deleteFirebaseUser).not.toHaveBeenCalled();
  });

  it('skips the Paddle call for a non-paddle or already-canceled subscription', async () => {
    const deps = makeDeps({
      findSubscription: mock(async () => ({
        subscriptionId: 'sub-1',
        source: 'paddle',
        status: 'canceled',
      })),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toEqual({ ok: true });
    expect(deps.cancelPaddle).not.toHaveBeenCalled();
    expect(deps.deleteUserData).toHaveBeenCalledTimes(1);
  });

  it('refuses with PLAID_DISCONNECT_FAILED and keeps the data when Plaid does not confirm', async () => {
    const deps = makeDeps({
      removePlaidConnections: mock(async () => ({
        removed: 1,
        retained: 1,
        failures: ['item x: timeout'],
      })),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toMatchObject({
      ok: false,
      status: 503,
      code: 'PLAID_DISCONNECT_FAILED',
    });
    expect(deps.retainConsentRecords).not.toHaveBeenCalled();
    expect(deps.deleteUserData).not.toHaveBeenCalled();
    expect(deps.deleteFirebaseUser).not.toHaveBeenCalled();
  });

  it('does not delete any data when consent retention fails', async () => {
    const deps = makeDeps({
      retainConsentRecords: mock(async () => {
        throw new Error('db down');
      }),
    });

    // A failure here propagates (the route answers 500 and the user
    // retries); the account must remain intact so the retry can stamp the
    // rows before anything is deleted.
    await expect(runAccountDeletion(deps, INPUT)).rejects.toThrow('db down');
    expect(deps.deleteUserData).not.toHaveBeenCalled();
    expect(deps.deleteFirebaseUser).not.toHaveBeenCalled();
  });

  it('treats a Firebase deletion failure as non-fatal after the data is gone', async () => {
    const deps = makeDeps({
      deleteFirebaseUser: mock(async () => {
        throw new Error('firebase down');
      }),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toEqual({ ok: true });
    expect(deps.deleteUserData).toHaveBeenCalledTimes(1);
    expect(deps.log).toHaveBeenCalled();
  });

  it('proceeds without a Paddle call when no subscription row exists', async () => {
    const deps = makeDeps({
      findSubscription: mock(async () => null),
    });

    const result = await runAccountDeletion(deps, INPUT);

    expect(result).toEqual({ ok: true });
    expect(deps.cancelPaddle).not.toHaveBeenCalled();
  });
});
