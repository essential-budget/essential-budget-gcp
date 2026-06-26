/**
 * Unit coverage for `TransactionRepository.bulkInsert` (slice 3c / D8): the method
 * now carries a per-row `balance_applied` flag into the multi-value INSERT so the
 * receipt reversal can later tell which rows moved the bank balance. The behavior
 * is proven against a real DB by the bulk-resolve / receipt-association integration
 * tests; this drives the method over a dispatching `sql` stub (a `transactionClient`
 * binds `this.sqlClient` to it) so the unit suite that diff-coverage reads exercises
 * the query-building lines.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createTransactionRepository } from '../transaction.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';

/** Captures the interpolated values the INSERT received so the test can assert
 * the balance_applied array was threaded into the query. */
let capturedValues: unknown[] = [];

function stubSql(): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/INSERT INTO transactions/.test(q)) {
      capturedValues = values;
      return Promise.resolve([{ id: 'tx-1', item_id: ITEM, amount: '760' }]);
    }
    return Promise.resolve([]);
  };
  // bulkInsert wraps the boolean flags with the driver's array helper; the stub
  // passes the array through so the test can assert what was interpolated.
  (fn as unknown as { array: (a: unknown) => unknown }).array = (a) => a;
  return fn as unknown as postgres.TransactionSql;
}

function repo() {
  return createTransactionRepository({ transactionClient: stubSql() });
}

describe('TransactionRepository.bulkInsert balance_applied', () => {
  it('returns [] without a query for an empty batch', async () => {
    capturedValues = [];
    const out = await repo().bulkInsert(PG_USER, BUDGET, []);
    expect(out).toEqual([]);
    expect(capturedValues).toEqual([]);
  });

  it('threads the per-row balance_applied flag into the INSERT and maps the returned rows', async () => {
    const out = await repo().bulkInsert(PG_USER, BUDGET, [
      {
        itemId: ITEM,
        scheduleId: SCHEDULE,
        position: 0,
        amount: 760,
        date: '2026-06-10',
        description: 'Walmart',
        hash: 'recptbalflag0001',
        source: 'manual',
        receiptId: '99999999-9999-4999-8999-999999999999',
        balanceApplied: true,
      },
    ]);
    expect(out).toEqual([{ id: 'tx-1', itemId: ITEM, amount: 760 }]);
    // The per-row balance_applied flags ([true]) were wrapped via the array
    // helper and interpolated into the INSERT.
    expect(
      capturedValues.some(
        (v) => Array.isArray(v) && v.length === 1 && v[0] === true,
      ),
    ).toBe(true);
  });

  it('defaults balance_applied to null when omitted', async () => {
    await repo().bulkInsert(PG_USER, BUDGET, [
      {
        itemId: ITEM,
        scheduleId: SCHEDULE,
        position: 1,
        amount: 500,
        date: '2026-06-10',
        description: 'Costco',
        hash: 'recptbalflag0009',
      },
    ]);
    expect(
      capturedValues.some(
        (v) => Array.isArray(v) && v.length === 1 && v[0] === null,
      ),
    ).toBe(true);
  });
});
