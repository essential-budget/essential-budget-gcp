/**
 * Account versions stay in step with the server (R005a/b).
 *
 * Runs the REAL EntityStateStore and the REAL MutationPipeline; only the HTTP
 * client is faked. The bug these lock: after a resolve or a save, the store
 * kept an account version the server had already moved past, so the next edit
 * sent that stale version and was rejected as a conflict. And a failed save
 * rolled back the WHOLE account list, reverting newer versions of accounts it
 * never touched.
 *
 * Rules under test:
 * - the optimistic copy keeps the local version (the sent `ver` is a
 *   precondition, not the new version);
 * - an HTTP response, a 409's currentData and a resolve's re-read accounts are
 *   applied only when their version is newer than the stored one;
 * - a rollback restores only the edited account, and only while the store
 *   still holds the optimistic value.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VersionConflictError } from '@eb-app/sse-client';
import type {
  Account,
  Flow,
  FlowEvent,
} from '@my-eb-app/shared/types/budget-tracker';

const { mockApiClient } = vi.hoisted(() => ({
  mockApiClient: { request: vi.fn() },
}));

vi.mock('../../ApiClient', () => ({
  ApiClient: { getInstance: () => mockApiClient },
}));

import { EntityStateStore } from '../../EntityStateStore';
import { AccountApiService } from '../AccountApiService';
import { FlowApiService } from '../FlowApiService';

const store = EntityStateStore.getInstance();

function account(overrides: Partial<Account> & { id: string }): Account {
  return {
    bgt: 'budget-1',
    nm: `Account ${overrides.id}`,
    bal: 100000,
    sort: 1,
    typ: 'checking',
    upd: '2026-09-01T12:00:00.000Z',
    ...overrides,
  } as Account;
}

const byId = (id: string) => store.currentAccounts!.find((a) => a.id === id)!;

/** Make the next PUT resolve with `body`, running `during` while in flight. */
function respondWith(body: unknown, during?: () => void) {
  mockApiClient.request.mockImplementationOnce(async () => {
    during?.();
    return body;
  });
}

/** Make the next request reject with `error`, running `during` first. */
function failWith(error: unknown, during?: () => void) {
  mockApiClient.request.mockImplementationOnce(async () => {
    during?.();
    throw error;
  });
}

let service: AccountApiService;

beforeEach(() => {
  mockApiClient.request.mockReset();
  (AccountApiService as unknown as { instance?: unknown }).instance = undefined;
  (FlowApiService as unknown as { instance?: unknown }).instance = undefined;
  service = AccountApiService.getInstance();
  store.budgetId = 'budget-1';
  store.setAccounts([
    account({ id: 'acc-1', bal: 100000, ver: 4 }),
    account({ id: 'acc-2', bal: 50000, ver: 2 }),
  ]);
  store.setSelectedAccount(null);
});

describe('AccountApiService.updateAccount - response and optimistic versions', () => {
  it('applies the response when its version is newer', async () => {
    respondWith(account({ id: 'acc-1', bal: 120000, ver: 5 }));

    await service.updateAccount('acc-1', { bal: 120000, ver: 4 });

    expect(byId('acc-1')).toMatchObject({ bal: 120000, ver: 5 });
  });

  it('ignores a response older than what an SSE event already applied', async () => {
    respondWith(account({ id: 'acc-1', bal: 120000, ver: 5 }), () =>
      // A collaborator's save arrives over SSE while ours is in flight.
      store.setAccounts([
        account({ id: 'acc-1', bal: 130000, ver: 6 }),
        byId('acc-2'),
      ]),
    );

    await service.updateAccount('acc-1', { bal: 120000, ver: 4 });

    expect(byId('acc-1')).toMatchObject({ bal: 130000, ver: 6 });
  });

  it('ignores a response with no version (nothing proves it is newer)', async () => {
    respondWith(account({ id: 'acc-1', bal: 999, ver: undefined }));

    await service.updateAccount('acc-1', { bal: 120000, ver: 4 });

    expect(byId('acc-1')).toMatchObject({ bal: 120000, ver: 4 });
  });

  it('keeps the local version in the optimistic copy, not the sent precondition', async () => {
    let inFlight: Account | undefined;
    respondWith(account({ id: 'acc-1', bal: 120000, ver: 5 }), () => {
      inFlight = byId('acc-1');
    });

    // A caller holding a stale copy sends ver 3; the store must not adopt it.
    store.setAccounts([
      account({ id: 'acc-1', bal: 100000, ver: 4 }),
      byId('acc-2'),
    ]);
    await service.updateAccount('acc-1', { bal: 120000, ver: 3 });

    expect(inFlight).toMatchObject({ bal: 120000, ver: 4 });
  });

  it('updates the selected account from a newer response', async () => {
    store.setSelectedAccount(byId('acc-1'));
    respondWith(account({ id: 'acc-1', bal: 120000, ver: 5 }));

    await service.updateAccount('acc-1', { bal: 120000, ver: 4 });

    expect(store.currentSelectedAccount).toMatchObject({ ver: 5 });
  });

  it('rejects an invalid update before any request is sent', async () => {
    // A zero version is outside the schema (versions start at 1).
    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 0 }),
    ).rejects.toThrow('Validation failed');

    expect(mockApiClient.request).not.toHaveBeenCalled();
  });

  it('never adds an account the list does not already hold', async () => {
    respondWith(account({ id: 'acc-9', bal: 1, ver: 1 }));

    await service.updateAccount('acc-1', { bal: 120000, ver: 4 });

    expect(store.currentAccounts!.map((a) => a.id)).toEqual(['acc-1', 'acc-2']);
  });
});

describe('AccountApiService.updateAccount - conflicts and rollback', () => {
  it('on a 409, rolls back the edit and adopts the server account', async () => {
    const serverCopy = account({ id: 'acc-1', bal: 80000, ver: 7 });
    failWith(new VersionConflictError('conflict', 7, serverCopy));

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toBeInstanceOf(VersionConflictError);

    expect(byId('acc-1')).toMatchObject({ bal: 80000, ver: 7 });
  });

  it('on a 409 whose currentData is older, keeps the newer stored account', async () => {
    failWith(
      new VersionConflictError(
        'conflict',
        3,
        account({ id: 'acc-1', bal: 1, ver: 3 }),
      ),
    );

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 2 }),
    ).rejects.toBeInstanceOf(VersionConflictError);

    expect(byId('acc-1')).toMatchObject({ bal: 100000, ver: 4 });
  });

  it('on a 409 whose currentData is malformed, upserts nothing and still rejects with the conflict', async () => {
    failWith(
      new VersionConflictError('conflict', 9, {
        id: 'acc-1',
        bal: 'not a number',
        ver: 9,
      }),
    );

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toBeInstanceOf(VersionConflictError);

    // The edit rolled back and nothing from the bad body reached the store.
    expect(byId('acc-1')).toMatchObject({ bal: 100000, ver: 4 });
  });

  it('on a 409 carrying another account, upserts nothing', async () => {
    failWith(
      new VersionConflictError(
        'conflict',
        9,
        account({ id: 'acc-2', bal: 1, ver: 9 }),
      ),
    );

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toBeInstanceOf(VersionConflictError);

    expect(byId('acc-2')).toMatchObject({ bal: 50000, ver: 2 });
  });

  it('a failed save never reverts ANOTHER account a newer event updated meanwhile', async () => {
    failWith(new Error('network down'), () =>
      store.setAccounts([
        byId('acc-1'),
        account({ id: 'acc-2', bal: 55000, ver: 3 }),
      ]),
    );

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toThrow();

    expect(byId('acc-1')).toMatchObject({ bal: 100000, ver: 4 });
    expect(byId('acc-2')).toMatchObject({ bal: 55000, ver: 3 });
  });

  it('a failed save never reverts the edited account once a newer version replaced it', async () => {
    failWith(new Error('network down'), () =>
      store.setAccounts([
        account({ id: 'acc-1', bal: 130000, ver: 5 }),
        byId('acc-2'),
      ]),
    );

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toThrow();

    expect(byId('acc-1')).toMatchObject({ bal: 130000, ver: 5 });
  });

  it('a failed save restores the selected account it had changed', async () => {
    store.setSelectedAccount(byId('acc-1'));
    failWith(new Error('network down'));

    await expect(
      service.updateAccount('acc-1', { bal: 120000, ver: 4 }),
    ).rejects.toThrow();

    expect(store.currentSelectedAccount).toMatchObject({
      bal: 100000,
      ver: 4,
    });
  });
});

describe('FlowApiService.resolveFlowEventAtomic - re-read accounts', () => {
  const flow = {
    id: 'flow-1',
    bgt: 'budget-1',
    nm: 'Rent',
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    sort: 1,
    upd: '2026-09-01T12:00:00.000Z',
    sch: [{ id: 'sch-1', res: [], del: [] }],
  } as unknown as Flow;

  const event = {
    schId: 'sch-1',
    pos: 1,
    dueOn: new Date('2026-09-10T12:00:00.000Z'),
    amt: 25000,
    item: flow,
  } as unknown as FlowEvent;

  beforeEach(() => {
    store.setFlows([flow]);
    store.setCategories([
      {
        id: 'cat-1',
        bgt: 'budget-1',
        nm: 'Bills',
        typ: 'E',
        sort: 1,
        children: [],
        upd: '2026-09-01T12:00:00.000Z',
      },
    ] as never);
  });

  it('adopts the re-read account version from the resolve response', async () => {
    respondWith({
      success: true,
      historyId: 'h1',
      accounts: [account({ id: 'acc-1', bal: 75000, ver: 5 })],
    });

    await FlowApiService.getInstance().resolveFlowEventAtomic(event);

    expect(byId('acc-1')).toMatchObject({ bal: 75000, ver: 5 });
  });

  it('ignores a re-read account older than the stored one', async () => {
    respondWith(
      {
        success: true,
        historyId: 'h1',
        accounts: [account({ id: 'acc-1', bal: 75000, ver: 5 })],
      },
      () =>
        store.setAccounts([
          account({ id: 'acc-1', bal: 70000, ver: 6 }),
          byId('acc-2'),
        ]),
    );

    await FlowApiService.getInstance().resolveFlowEventAtomic(event);

    expect(byId('acc-1')).toMatchObject({ bal: 70000, ver: 6 });
  });

  it('a failed resolve restores only the account it moved, and not once replaced', async () => {
    failWith(new Error('network down'), () =>
      store.setAccounts([
        byId('acc-1'),
        account({ id: 'acc-2', bal: 55000, ver: 3 }),
      ]),
    );

    await expect(
      FlowApiService.getInstance().resolveFlowEventAtomic(event),
    ).rejects.toThrow();

    // acc-1's optimistic -25000 is undone; acc-2's newer version survives.
    expect(byId('acc-1')).toMatchObject({ bal: 100000, ver: 4 });
    expect(byId('acc-2')).toMatchObject({ bal: 55000, ver: 3 });
  });
});
