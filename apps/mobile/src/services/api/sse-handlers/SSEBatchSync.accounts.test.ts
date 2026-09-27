/**
 * Composite SSE events (resolve, delete cascade, undo) carry the accounts they
 * moved. Like the bulk path, an account in a composite event is applied only
 * when its version is newer than the stored one: a late echo of a resolve
 * must not regress an account a newer save or response already applied
 * (R005, the version the next edit sends).
 */

import { describe, it, expect, vi } from 'vitest';

vi.mock('./SSESystemSync', () => ({
  acknowledgeEvent: vi.fn(),
}));

import { handleCompositeUpdate } from './SSEBatchSync';
import { EntityStateStore } from '../EntityStateStore';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

const BUDGET = 'budget-1';

function account(id: string, bal: number, ver?: number): Account {
  return {
    id,
    bgt: BUDGET,
    nm: `Account ${id}`,
    bal,
    sort: 1,
    typ: 'checking',
    upd: '2026-09-01T12:00:00.000Z',
    ...(ver !== undefined && { ver }),
  } as Account;
}

function freshStore(accounts: Account[]) {
  const store = EntityStateStore.getInstance();
  store.budgetId = BUDGET;
  store.lastEventTimestamp = 0;
  store.setAccounts(accounts);
  return store;
}

function resolveEcho(accounts: Account[]) {
  return {
    budgetId: BUDGET,
    operation: 'updated',
    affectedEntities: { accounts: accounts.map((a) => a.id) },
    data: { accounts },
  };
}

describe('handleCompositeUpdate - account versions', () => {
  it('skips an account whose event version is not newer than the stored one', () => {
    const store = freshStore([account('acc-1', 75000, 6)]);

    handleCompositeUpdate(store, resolveEcho([account('acc-1', 80000, 5)]));
    expect(store.currentAccounts![0]).toMatchObject({ bal: 75000, ver: 6 });

    // An equal version is an echo of what is already applied.
    handleCompositeUpdate(store, resolveEcho([account('acc-1', 1, 6)]));
    expect(store.currentAccounts![0]).toMatchObject({ bal: 75000, ver: 6 });
  });

  it('applies an account whose event version is newer', () => {
    const store = freshStore([account('acc-1', 100000, 4)]);

    handleCompositeUpdate(store, resolveEcho([account('acc-1', 75000, 5)]));

    expect(store.currentAccounts![0]).toMatchObject({ bal: 75000, ver: 5 });
  });

  it('gates each account on its own version', () => {
    const store = freshStore([
      account('acc-1', 100000, 4),
      account('acc-2', 50000, 9),
    ]);

    handleCompositeUpdate(
      store,
      resolveEcho([account('acc-1', 75000, 5), account('acc-2', 60000, 8)]),
    );

    expect(store.currentAccounts!.map((a) => [a.id, a.bal, a.ver])).toEqual([
      ['acc-1', 75000, 5],
      ['acc-2', 50000, 9],
    ]);
  });

  it('still applies an unversioned account (version checks are optional on the wire)', () => {
    const store = freshStore([account('acc-1', 100000, 4)]);

    handleCompositeUpdate(store, resolveEcho([account('acc-1', 75000)]));

    expect(store.currentAccounts![0]).toMatchObject({ bal: 75000 });
  });
});
