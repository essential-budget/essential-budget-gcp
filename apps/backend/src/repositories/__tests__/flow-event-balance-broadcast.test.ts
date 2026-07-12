/**
 * Unit coverage for `FlowEventChangeRepository.applyBalanceImpactAndBroadcast`'s
 * slice 7b-3 / D9 change: a manual single-transaction add/edit/delete now emits an
 * account-update SSE carrying the server-authoritative `{ before, after }` + source
 * 'transaction' (via the shared `AccountRepository.broadcastBalanceChanges`). The
 * real path runs against a DB in the item-event integration suites; this drives the
 * private method over a dispatching `sql` stub (a `transactionClient` binds
 * `this.sqlClient`) and captures the published event via an `eventQueue`, so the
 * unit suite that diff-coverage reads exercises the changed wiring.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createFlowEventChangeRepository } from '../flow-event-change.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM = '33333333-3333-4333-8333-333333333333';

/**
 * Dispatches: the items SELECT returns one expense item on ACC; the accounts
 * UPDATE returns the post-change balance; the access-info CTE returns one
 * recipient; the accounts SELECT (findById) returns the account row. `afterBal`
 * = the balance the UPDATE returns; when undefined the UPDATE matches no row
 * (net-zero / RLS denied) and nothing is broadcast.
 */
function stubSql(afterBal: number | undefined): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/FROM\s+flows\s+i/.test(q))
      return Promise.resolve([
        {
          id: ITEM,
          account_id: ACC,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ]);
    if (/UPDATE\s+accounts\s+a/.test(q))
      return Promise.resolve(
        afterBal === undefined ? [] : [{ balance: afterBal }],
      );
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/FROM\s+accounts\s+a/.test(q))
      return Promise.resolve([
        {
          id: values[0],
          budget_id: BUDGET,
          name: 'Checking',
          description: null,
          balance: afterBal,
          icon_name: null,
          sort_order: 0,
          type: 1,
          version: 1,
          updated_at: new Date(),
          plaid_account_id: null,
        },
      ]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

type QueuedAccountEvent = DataChangeEvent & {
  entityId?: string;
  balanceChange?: { before: number; after: number };
  balanceSource?: string;
};

function call(
  afterBal: number | undefined,
  queue: DataChangeEvent[],
): Promise<void> {
  const repo = createFlowEventChangeRepository({
    transactionClient: stubSql(afterBal),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
  // Private helper - cast to reach it; it is what addTransaction / updateTransactions
  // call after writing a transaction row.
  return (
    repo as unknown as {
      applyBalanceImpactAndBroadcast: (
        u: string,
        b: string,
        flows: Array<{ flowId: string; amount: number }>,
      ) => Promise<void>;
    }
  ).applyBalanceImpactAndBroadcast(PG_USER, BUDGET, [
    { flowId: ITEM, amount: 760 },
  ]);
}

describe('FlowEventChangeRepository.applyBalanceImpactAndBroadcast (D9 / slice 7b-3)', () => {
  it('emits an account event carrying before/after + source "transaction"', async () => {
    const queue: DataChangeEvent[] = [];
    // Expense 760 on Checking: the UPDATE returns 99240, so before = 100000.
    await call(99240, queue);

    expect(queue).toHaveLength(1);
    const ev = queue[0] as QueuedAccountEvent;
    expect(ev.eventType).toBe('account');
    expect(ev.entityId).toBe(ACC);
    expect(ev.balanceChange).toEqual({ before: 100000, after: 99240 });
    expect(ev.balanceSource).toBe('transaction');
  });

  it('emits nothing when no balance moved (net-zero / RLS-denied UPDATE)', async () => {
    const queue: DataChangeEvent[] = [];
    await call(undefined, queue);
    expect(queue).toHaveLength(0);
  });
});
