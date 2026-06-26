/**
 * Unit coverage for `AccountRepository.broadcastBalanceChanges` (slice 7b-3 / D9):
 * the SINGLE place that turns per-account `{ before, after }` into account-update
 * SSE carrying the balance signal + source for the mobile before/after toast. Its
 * real wiring is proven against a DB in integration-tests/receipt-association-confirm.test.ts;
 * this drives the method over a dispatching `sql` stub (a `transactionClient` binds
 * `this.sqlClient` to it) and captures published events via an `eventQueue`, so the
 * unit suite that diff-coverage reads exercises the guard + publish lines.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createAccountRepository } from '../account.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACC_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ACC_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/**
 * Dispatches on query text: the access-info CTE returns one recipient; the
 * accounts SELECT returns a row for any account in `accounts`, NO row otherwise
 * (account gone / RLS denied -> skipped).
 */
function stubSql(accounts: Record<string, boolean>): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/FROM\s+accounts\s+a/.test(q)) {
      const accountId = values[0] as string; // a.id = ${accountId}
      return accounts[accountId]
        ? Promise.resolve([
            {
              id: accountId,
              budget_id: BUDGET,
              name: accountId === ACC_A ? 'Checking' : 'Savings',
              description: null,
              balance: 0,
              icon_name: null,
              sort_order: 0,
              type: 1,
              version: 1,
              updated_at: new Date(),
              plaid_account_id: null,
            },
          ])
        : Promise.resolve([]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function repo(
  accounts: Record<string, boolean>,
  opts?: { eventQueue?: DataChangeEvent[] },
) {
  return createAccountRepository({
    transactionClient: stubSql(accounts),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: opts?.eventQueue,
  });
}

type QueuedAccountEvent = DataChangeEvent & {
  entityId?: string;
  budgetId?: string;
  balanceChange?: { before: number; after: number };
  balanceSource?: string;
};

describe('AccountRepository.broadcastBalanceChanges (D9 / slice 7b-3)', () => {
  it('publishes one account-update event per change carrying before/after + source + correlationId', async () => {
    const queue: DataChangeEvent[] = [];
    await repo(
      { [ACC_A]: true },
      { eventQueue: queue },
    ).broadcastBalanceChanges(
      PG_USER,
      BUDGET,
      [{ accountId: ACC_A, before: 100000, after: 99240 }],
      'transaction',
    );

    expect(queue).toHaveLength(1);
    const ev = queue[0] as QueuedAccountEvent;
    expect(ev.eventType).toBe('account');
    expect(ev.entityId).toBe(ACC_A);
    expect(ev.budgetId).toBe(BUDGET);
    expect(ev.balanceChange).toEqual({ before: 100000, after: 99240 });
    expect(ev.balanceSource).toBe('transaction');
    // correlationId rides the event so the mobile own-action filter fires the toast.
    expect(ev.correlationId).toBe('cid-own');
  });

  it('publishes one event per account for a multi-account (cross-account) change', async () => {
    const queue: DataChangeEvent[] = [];
    await repo(
      { [ACC_A]: true, [ACC_B]: true },
      { eventQueue: queue },
    ).broadcastBalanceChanges(
      PG_USER,
      BUDGET,
      [
        { accountId: ACC_A, before: -1900, after: 0 },
        { accountId: ACC_B, before: 0, after: -1900 },
      ],
      'receipt',
    );

    expect(queue).toHaveLength(2);
    const byId = new Map(
      (queue as QueuedAccountEvent[]).map((e) => [e.entityId, e]),
    );
    expect(byId.get(ACC_A)!.balanceChange).toEqual({ before: -1900, after: 0 });
    expect(byId.get(ACC_B)!.balanceChange).toEqual({ before: 0, after: -1900 });
    expect(byId.get(ACC_A)!.balanceSource).toBe('receipt');
  });

  it('publishes nothing for an empty change list (no query)', async () => {
    const queue: DataChangeEvent[] = [];
    await repo({}, { eventQueue: queue }).broadcastBalanceChanges(
      PG_USER,
      BUDGET,
      [],
      'receipt',
    );
    expect(queue).toHaveLength(0);
  });

  it('publishes nothing when firebaseUid is missing (SSE cannot route)', async () => {
    const queue: DataChangeEvent[] = [];
    // Build the repo with NO firebaseUid (the helper would otherwise default one).
    await createAccountRepository({
      transactionClient: stubSql({ [ACC_A]: true }),
      eventQueue: queue,
    }).broadcastBalanceChanges(
      PG_USER,
      BUDGET,
      [{ accountId: ACC_A, before: 100, after: 90 }],
      'receipt',
    );
    expect(queue).toHaveLength(0);
  });

  it('skips an account that no longer resolves (account gone / RLS denied)', async () => {
    const queue: DataChangeEvent[] = [];
    // ACC_A resolves, ACC_B does not -> only one event.
    await repo(
      { [ACC_A]: true },
      { eventQueue: queue },
    ).broadcastBalanceChanges(
      PG_USER,
      BUDGET,
      [
        { accountId: ACC_A, before: 100, after: 90 },
        { accountId: ACC_B, before: 50, after: 40 },
      ],
      'transaction',
    );
    expect(queue).toHaveLength(1);
    expect((queue[0] as QueuedAccountEvent).entityId).toBe(ACC_A);
  });
});
