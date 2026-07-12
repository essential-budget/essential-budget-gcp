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

let capturedQueries: string[] = [];

function stubSql(): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    capturedQueries.push(q);
    if (/INSERT INTO transactions/.test(q)) {
      capturedValues = values;
      return Promise.resolve([{ id: 'tx-1', flow_id: ITEM, amount: '760' }]);
    }
    if (/SELECT th\.flow_id, th\.hash/.test(q)) {
      return Promise.resolve([{ flow_id: ITEM, hash: 'hashA' }]);
    }
    if (/SELECT\s+t\.flow_id,\s+t\.position/.test(q)) {
      return Promise.resolve([
        { flow_id: ITEM, position: 3, total_spent: 4200 },
      ]);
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
        flowId: ITEM,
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
    expect(out).toEqual([{ id: 'tx-1', flowId: ITEM, amount: 760 }]);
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
        flowId: ITEM,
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

describe('TransactionRepository flow_id read paths (slice 6.1)', () => {
  it('findExistingHashes keys the set by flow_id-hash with the flows RLS join', async () => {
    capturedQueries = [];
    const out = await repo().findExistingHashes(
      PG_USER,
      BUDGET,
      [ITEM],
      ['hashA'],
    );
    expect(out.has(`${ITEM}-hashA`)).toBe(true);
    const q = capturedQueries.find((x) => /transaction_hashes th/.test(x))!;
    expect(q).toContain('INNER JOIN flows i ON i.id = th.flow_id');
    expect(q).toContain('budget_access');
  });

  it('findExistingHashes returns an empty set without a query for no ids', async () => {
    capturedQueries = [];
    const out = await repo().findExistingHashes(PG_USER, BUDGET, [], []);
    expect(out.size).toBe(0);
    expect(capturedQueries).toEqual([]);
  });

  it('bulkInsertHashes inserts (flow_id, hash) rows behind the edit/owner RLS guard', async () => {
    capturedQueries = [];
    await repo().bulkInsertHashes(PG_USER, BUDGET, [
      { flowId: ITEM, hash: 'hashB', date: '2026-06-10' },
    ]);
    const q = capturedQueries.find((x) =>
      /INSERT INTO transaction_hashes/.test(x),
    )!;
    expect(q).toContain('(flow_id, hash, processed_date)');
    expect(q).toContain("permission IN ('edit', 'owner')");
    expect(q).toContain('ON CONFLICT (flow_id, hash) DO NOTHING');
  });

  it('getSumsByFlowPositions maps sums under flow_id|position keys', async () => {
    capturedQueries = [];
    const out = await repo().getSumsByFlowPositions(
      PG_USER,
      BUDGET,
      [ITEM],
      [3],
    );
    expect(out.get(`${ITEM}|3`)).toBe(4200);
    const q = capturedQueries.find((x) => /total_spent/.test(x))!;
    expect(q).toContain('GROUP BY t.flow_id, t.position');
    expect(q).toContain('budget_access');
  });
});
