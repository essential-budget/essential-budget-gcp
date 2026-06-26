/**
 * Unit coverage for the D8 suppression in `computeReceiptSuggestions`: once a
 * receipt has itemized postings (it was "Added to budget"), a bank-match
 * (txHash-bearing) suggestion is no longer offered, because `attachReceipt`'s D8
 * exclusivity guard would reject that link. The real-DB behavior of the
 * suggestion stages and the guard itself lives in
 * integration-tests/receipt-attach.test.ts; this drives the service over a
 * dispatching `sql` stub (which keys on the static query text and ignores the
 * interpolated postgres fragments) with stages 2/3 disabled via empty budget
 * data, so only the stage-1 transaction match (the txHash source) runs.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';

// db/config reads these at module load; set before importing the service.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.NODE_ENV ||= 'test';

const { computeReceiptSuggestions } = await import(
  '../receipt-suggest.service'
);

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';

function receipt(): Receipt {
  return {
    id: RECEIPT,
    bgt: BUDGET,
    pst: 'C',
    dt: '2026-06-20',
    tot: 5000,
    cur: 'USD',
    mer: 'Walmart',
    merN: 'WALMART',
    ver: 1,
  } as unknown as Receipt;
}

// One bank transaction this receipt matches on amount + merchant + date, so
// stage 1 produces a "transaction" suggestion carrying its hash.
const bankTxRow = {
  schedule_id: '44444444-4444-4444-8444-444444444444',
  position: 8,
  amount: 5000,
  description: 'WAL-MART #2392',
  hash: 'banktxhash000001',
  in_history: false,
  item_id: '55555555-5555-4555-8555-555555555555',
  item_name: 'Groceries',
  account_id: '66666666-6666-4666-8666-666666666666',
  date: new Date('2026-06-20T12:00:00.000Z'),
};

function stubSql(hasPostings: boolean): postgres.Sql {
  return ((strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    // The D8 "already has itemized postings" EXISTS probe.
    if (/SELECT EXISTS/.test(q) && /receipt_id/.test(q)) {
      return Promise.resolve([{ exists: hasPostings }]);
    }
    if (/FROM budgets b/.test(q)) {
      return Promise.resolve([{ currency: 'USD' }]);
    }
    // Stage-1 transaction candidates (the txHash source).
    if (/FROM transactions t/.test(q) && /date BETWEEN/.test(q)) {
      return Promise.resolve([bankTxRow]);
    }
    // merchant_aliases, history, and any interpolated empty fragment.
    return Promise.resolve([]);
  }) as unknown as postgres.Sql;
}

// Stages 2/3 need budget items; empty data confines the test to stage 1.
function deps(hasPostings: boolean) {
  return {
    sql: stubSql(hasPostings),
    loadBudgetData: async () => ({
      items: [],
      changes: [],
      accounts: [],
      categories: [],
    }),
  } as unknown as Parameters<typeof computeReceiptSuggestions>[4];
}

describe('computeReceiptSuggestions D8 suppression', () => {
  it('offers the bank-match suggestion when the receipt has no itemized postings', async () => {
    const { suggestions } = await computeReceiptSuggestions(
      PG_USER,
      BUDGET,
      receipt(),
      undefined,
      deps(false),
    );
    const top = suggestions[0];
    expect(top?.stage).toBe('transaction');
    expect(top?.txHash).toBe('banktxhash000001');
  });

  it('suppresses the bank-match suggestion once itemized postings exist', async () => {
    const { suggestions } = await computeReceiptSuggestions(
      PG_USER,
      BUDGET,
      receipt(),
      undefined,
      deps(true),
    );
    expect(suggestions.some((s) => s.txHash)).toBe(false);
  });
});
