/**
 * Unit coverage for the slice 7b-3 / D9 addition to `reverseReceiptPostings`: when
 * a receipt's postings are reversed (delete / detach / cross-account re-confirm) and
 * the caller wired SSE (firebaseUid), the restored bank balance is broadcast as
 * account-update SSE carrying `{ before, after }` + source 'receipt', AND the
 * reversal returns the per-account `balanceChanges`. The DB behaviour is proven in
 * integration-tests/receipt-association-confirm.test.ts; this drives the function
 * over a dispatching `sql` stub and captures the published events via `eventQueue`,
 * so the unit suite that diff-coverage reads exercises the broadcast branch.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { reverseReceiptPostings } from '../../services/receipt-posting-reversal';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM = '44444444-4444-4444-8444-444444444444';

/**
 * Dispatches the reversal's queries. `deletedRows` is what the open-posting DELETE
 * returns (flow_id/position/hash/amount/balance_applied); the items SELECT maps
 * ITEM to an expense on ACC; the accounts UPDATE returns `afterBal`; the access CTE
 * returns one recipient; the accounts SELECT returns the account row.
 */
function stubSql(
  deletedRows: Array<{
    flow_id: string;
    position: number;
    hash: string | null;
    amount: number;
    balance_applied: boolean | null;
  }>,
  afterBal: number,
): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/DELETE FROM transactions t/.test(q))
      return Promise.resolve(deletedRows);
    if (/DELETE FROM transaction_hashes/.test(q)) return Promise.resolve([]);
    if (/DELETE FROM receipt_transaction_lines/.test(q))
      return Promise.resolve([]);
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
      return Promise.resolve([{ balance: afterBal }]);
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

const cashRow = {
  flow_id: ITEM,
  position: 3,
  hash: null,
  amount: 1900,
  balance_applied: true,
};

describe('reverseReceiptPostings - balance broadcast (D9 / slice 7b-3)', () => {
  it('broadcasts the restored balance + returns balanceChanges when SSE is wired', async () => {
    const queue: DataChangeEvent[] = [];
    // Reversing a -1900 expense restores the balance to 0; before = -1900.
    const out = await reverseReceiptPostings({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: stubSql([cashRow], 0),
      firebaseUid: 'fb-uid',
      correlationId: 'cid-own',
      eventQueue: queue,
    });

    expect(out.removed).toBe(1);
    expect(out.balanceChanges).toEqual([
      { accountId: ACC, before: -1900, after: 0 },
    ]);
    // The caller needs the emptied (item, position) tuples to tell clients
    // about events it does not re-post (the vacated-event composite).
    expect(out.reversedEvents).toEqual([{ flowId: ITEM, position: 3 }]);
    expect(queue).toHaveLength(1);
    const ev = queue[0] as QueuedAccountEvent;
    expect(ev.eventType).toBe('account');
    expect(ev.entityId).toBe(ACC);
    expect(ev.balanceChange).toEqual({ before: -1900, after: 0 });
    expect(ev.balanceSource).toBe('receipt');
    expect(ev.correlationId).toBe('cid-own');
  });

  it('reverses the balance silently (no broadcast) when no SSE context is given', async () => {
    const queue: DataChangeEvent[] = [];
    const out = await reverseReceiptPostings({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: stubSql([cashRow], 0),
      // no firebaseUid -> a pure DB reversal; the balance still returns.
      eventQueue: queue,
    });
    expect(out.removed).toBe(1);
    expect(out.balanceChanges).toEqual([
      { accountId: ACC, before: -1900, after: 0 },
    ]);
    expect(queue).toHaveLength(0);
  });

  it('does NOT broadcast a balance-inert (bank-matched) reversal', async () => {
    const queue: DataChangeEvent[] = [];
    const out = await reverseReceiptPostings({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      // balance_applied=false -> the posting never moved a balance.
      sql: stubSql([{ ...cashRow, balance_applied: false }], 0),
      firebaseUid: 'fb-uid',
      eventQueue: queue,
    });
    expect(out.removed).toBe(1);
    expect(out.balanceChanges).toEqual([]);
    expect(queue).toHaveLength(0);
  });

  it('returns an empty result when nothing was reversed', async () => {
    const queue: DataChangeEvent[] = [];
    const out = await reverseReceiptPostings({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: stubSql([], 0),
      firebaseUid: 'fb-uid',
      eventQueue: queue,
    });
    expect(out).toEqual({
      removed: 0,
      balanceChanges: [],
      reversedEvents: [],
      applied: false,
    });
    expect(queue).toHaveLength(0);
  });
});
