/**
 * Unit coverage for two invariants of
 * `ItemEventChangeRepository.updateTransactions`:
 *
 * 1. RECEIPT GUARD: rows posted from a receipt (`receipt_id IS NOT NULL`) are
 *    READ-ONLY in the event-save diff. The save must never DELETE or UPDATE
 *    them (their amounts come from the receipt's lines; edits belong on the
 *    receipt), must keep their hash guard registered (dropping it would let a
 *    receipt re-confirm double-post), and must keep their amounts out of both
 *    balance sums.
 *
 * 2. ROW-SCOPED REGISTRY: transaction_hashes writes are derived from the
 *    exact rows this save mutates - remove only the deleted rows' own hashes,
 *    add only the inserted rows' hashes. The registry must never be diffed
 *    item-wide (that wiped guards belonging to the item's OTHER events).
 *
 * Drives the real method over a dispatching `sql` stub (a `transactionClient`
 * binds `this.sqlClient` and executeInTransaction joins it) and captures every
 * mutation query + its bound values. The full diff behavior against a real DB
 * is covered in integration-tests/update-transactions-diff.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createItemEventChangeRepository } from '../item-event-change.repository';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const CHANGE = '44444444-4444-4444-8444-444444444444';
const SCHEDULE = '55555555-5555-4555-8555-555555555555';
const RECEIPT_TX = '66666666-6666-4666-8666-666666666666';
const MANUAL_TX = '77777777-7777-4777-8777-777777777777';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const BANK_TX = '99999999-9999-4999-8999-999999999999';

/** One receipt-posted row (hash-guarded) and one manual row on the event. */
const existingRows = () => [
  {
    id: RECEIPT_TX,
    amount: '1900',
    date: new Date('2026-06-15T12:00:00.000Z'),
    description: 'Test Mart',
    hash: 'rcpt-hash-16char',
    receipt_id: '88888888-8888-4888-8888-888888888888',
  },
  {
    id: MANUAL_TX,
    amount: '500',
    date: new Date('2026-06-16T12:00:00.000Z'),
    description: 'Cash top-up',
    hash: null,
    receipt_id: null,
  },
];

/** A bank-reconciled row (hash on the row) alongside the manual row. */
const bankRow = () => ({
  id: BANK_TX,
  amount: '750',
  date: new Date('2026-06-17T12:00:00.000Z'),
  description: 'POS DEBIT',
  hash: 'bank-hash-16char',
  receipt_id: null,
});

interface Captured {
  query: string;
  values: unknown[];
}

/**
 * Dispatches updateTransactions' queries: the FOR UPDATE change read, the
 * existing-rows read, and the balance path; findById's post-commit read
 * (alias `c`) returns no row so no SSE event is built. Every executed query
 * is recorded in `captured`. `rows` is what the event currently holds.
 */
function stubSql(
  captured: Captured[],
  rows: Array<Record<string, unknown>> = existingRows(),
): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    captured.push({ query: q, values });
    if (/FROM item_event_changes iec/.test(q))
      return Promise.resolve([
        {
          id: CHANGE,
          item_id: ITEM,
          schedule_id: SCHEDULE,
          position: 2,
        },
      ]);
    if (/SELECT id, amount, date, description, hash, receipt_id/.test(q))
      return Promise.resolve(rows);
    if (/FROM\s+items\s+i/.test(q))
      return Promise.resolve([
        {
          id: ITEM,
          account_id: ACC,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ]);
    if (/UPDATE\s+accounts\s+a/.test(q))
      return Promise.resolve([{ balance: 500 }]);
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/FROM\s+accounts\s+a/.test(q))
      return Promise.resolve([
        {
          id: ACC,
          budget_id: BUDGET,
          name: 'Checking',
          description: null,
          balance: 500,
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

function makeRepo(
  captured: Captured[],
  queue: DataChangeEvent[],
  rows?: Array<Record<string, unknown>>,
) {
  return createItemEventChangeRepository({
    transactionClient: stubSql(captured, rows),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

const manualIncoming = () => ({
  id: MANUAL_TX,
  date: '2026-06-16T12:00:00.000Z',
  description: 'Cash top-up',
  amount: 500,
});

describe('ItemEventChangeRepository.updateTransactions - receipt guard', () => {
  it('never deletes an omitted receipt-linked row (and nets no balance change)', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    // The client saves WITHOUT the receipt row (e.g. a stale client): only the
    // unchanged manual row comes in. The receipt row must be retained.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      manualIncoming(),
    ]);

    const deletes = captured.filter((c) =>
      /DELETE FROM transactions\b/.test(c.query),
    );
    expect(deletes).toHaveLength(0);
    // Balance sums exclude the protected 1900: old 500 vs new 500 -> no-op.
    expect(
      captured.some((c) => /UPDATE\s+accounts\s+a/.test(c.query)),
    ).toBeFalse();
  });

  it('drops an incoming edit that claims a receipt-linked row id', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    // The client tries to change the receipt row's amount to 9999.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      {
        id: RECEIPT_TX,
        date: '2026-06-15T12:00:00.000Z',
        description: 'Test Mart',
        amount: 9999,
      },
      manualIncoming(),
    ]);

    expect(
      captured.some((c) => /UPDATE transactions\b/.test(c.query)),
    ).toBeFalse();
    expect(
      captured.some((c) => /DELETE FROM transactions\b/.test(c.query)),
    ).toBeFalse();
    // The 9999 must not leak into the balance either (new 500 vs old 500).
    expect(
      captured.some((c) => /UPDATE\s+accounts\s+a/.test(c.query)),
    ).toBeFalse();
  });

  it('keeps the receipt row hash guard registered across a save', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    // Incoming carries no hashes at all; the protected row's hash must still
    // count as "kept" so it is not removed from transaction_hashes.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      manualIncoming(),
    ]);

    expect(
      captured.some((c) => /DELETE FROM transaction_hashes/.test(c.query)),
    ).toBeFalse();
  });

  it('still deletes a plain row and applies its balance reversal', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    // The manual row is removed; only the (read-only) receipt row remains in
    // the incoming array, exactly as the modal sends it.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      {
        id: RECEIPT_TX,
        date: '2026-06-15T12:00:00.000Z',
        description: 'Test Mart',
        amount: 1900,
      },
    ]);

    const del = captured.find((c) =>
      /DELETE FROM transactions\b/.test(c.query),
    );
    expect(del).toBeDefined();
    expect(del!.values[0]).toEqual([MANUAL_TX]);
    // The DELETE carries the defense-in-depth receipt filter.
    expect(del!.query).toContain('receipt_id IS NULL');
    // Old editable sum 500 -> new editable sum 0: the balance path runs.
    expect(
      captured.some((c) => /UPDATE\s+accounts\s+a/.test(c.query)),
    ).toBeTrue();
  });
});

describe('ItemEventChangeRepository.updateTransactions - row-scoped registry', () => {
  const bankIncoming = () => ({
    id: BANK_TX,
    date: '2026-06-17T12:00:00.000Z',
    description: 'POS DEBIT',
    amount: 750,
  });

  it('never reads or diffs the registry item-wide', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], [bankRow()]);

    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      bankIncoming(),
    ]);

    // The old implementation started with `SELECT DISTINCT th.hash ... WHERE
    // th.item_id = ...` and then removed every item hash absent from this ONE
    // event's incoming rows. That read must be gone entirely.
    expect(
      captured.some(
        (c) =>
          /FROM transaction_hashes/.test(c.query) &&
          /th\.item_id/.test(c.query),
      ),
    ).toBeFalse();
  });

  it('keeps a retained bank row hash registered (modal saves carry no hashes)', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], [bankRow()]);

    // The event editor re-sends the bank row unchanged, WITHOUT its hash
    // (the modal never carries hashes). Previously this removed the item's
    // registered hash, letting the bank feed re-match the same transaction.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      bankIncoming(),
    ]);

    expect(
      captured.some((c) => /DELETE FROM transaction_hashes/.test(c.query)),
    ).toBeFalse();
  });

  it('removes exactly the deleted row hash', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], [bankRow()]);

    // The bank row is removed from the event.
    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, []);

    const hashDelete = captured.find((c) =>
      /DELETE FROM transaction_hashes/.test(c.query),
    );
    expect(hashDelete).toBeDefined();
    // Bound values: item id then the removed hashes.
    expect(hashDelete!.values).toContainEqual(['bank-hash-16char']);
  });

  it('registers an inserted hashed row with its date as processed_date', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], []);

    await repo.updateTransactions(PG_USER, CHANGE, BUDGET, ITEM, [
      {
        date: '2026-06-18T12:00:00.000Z',
        description: 'NEW POS DEBIT',
        amount: 320,
        hash: 'new-bank-hash-16',
      },
    ]);

    const hashInsert = captured.find((c) =>
      /INSERT INTO transaction_hashes/.test(c.query),
    );
    expect(hashInsert).toBeDefined();
    expect(hashInsert!.query).toContain('processed_date');
    expect(hashInsert!.query).toContain(
      'ON CONFLICT (item_id, hash) DO NOTHING',
    );
    expect(hashInsert!.values).toContainEqual(['new-bank-hash-16']);
    expect(hashInsert!.values).toContainEqual(['2026-06-18T12:00:00.000Z']);
    // The row INSERT stores the hash on the row too (the durable ledger).
    const rowInsert = captured.find((c) =>
      /INSERT INTO transactions\b/.test(c.query),
    );
    expect(rowInsert).toBeDefined();
  });
});
