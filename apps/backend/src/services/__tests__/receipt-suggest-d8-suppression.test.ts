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

const { computeReceiptSuggestions, computeBatchMatchedEvents } = await import(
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
  flow_id: '55555555-5555-4555-8555-555555555555',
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

// Stages 2/3 need budget flows; empty data confines the test to stage 1.
function deps(hasPostings: boolean) {
  return {
    sql: stubSql(hasPostings),
    loadBudgetData: async () => ({
      flows: [],
      changes: [],
      accounts: [],
      categories: [],
    }),
  } as unknown as Parameters<typeof computeReceiptSuggestions>[4];
}

describe('computeReceiptSuggestions stage 3 (deterministic matcher over calculated events)', () => {
  // Real budget data so stages 2/3 run: the service calls the SHARED
  // calculateFlowEvents over the budget's Items and matches the receipt
  // against the calculated open occurrences (amount + date agreement).
  const ACCOUNT = '77777777-7777-4777-8777-777777777777';
  const CATEGORY = '88888888-8888-4888-8888-888888888888';
  const ITEM = '99999999-9999-4999-8999-999999999999';
  const SCHEDULE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  function budgetDataDeps() {
    const account = {
      id: ACCOUNT,
      bgt: BUDGET,
      nm: 'Checking',
      bal: 100000,
      sort: 1,
      upd: '2026-06-01T12:00:00.000Z',
    };
    const category = {
      id: CATEGORY,
      bgt: BUDGET,
      typ: 'E',
      nm: 'Groceries',
      sort: 1,
      upd: '2026-06-01T12:00:00.000Z',
    };
    const item = {
      id: ITEM,
      bgt: BUDGET,
      nm: 'Groceries',
      act: ACCOUNT,
      cat: CATEGORY,
      auto: false,
      sort: 1,
      // One-time occurrence on the receipt date, matching the receipt total.
      sch: [{ id: SCHEDULE, amt: 5000, rep: false, on: '2026-06-20' }],
      upd: '2026-06-01T12:00:00.000Z',
    };
    return {
      // No bank transactions: stage 1 stays quiet so the matcher's own
      // suggestion is unambiguous.
      sql: ((strings: TemplateStringsArray) => {
        const q = strings.join(' ');
        if (/SELECT EXISTS/.test(q) && /receipt_id/.test(q)) {
          return Promise.resolve([{ exists: false }]);
        }
        if (/FROM budgets b/.test(q)) {
          return Promise.resolve([{ currency: 'USD' }]);
        }
        return Promise.resolve([]);
      }) as unknown as postgres.Sql,
      loadBudgetData: async () => ({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
      }),
    } as unknown as Parameters<typeof computeReceiptSuggestions>[4];
  }

  it('suggests the calculated open occurrence that agrees on amount and date', async () => {
    const { suggestions } = await computeReceiptSuggestions(
      PG_USER,
      BUDGET,
      receipt(),
      undefined,
      budgetDataDeps(),
    );
    const matcher = suggestions.find((s) => s.stage === 'matcher');
    expect(matcher).toBeDefined();
    expect(matcher).toMatchObject({
      confidence: 'medium',
      autoAttach: false,
      flowId: ITEM,
      flowName: 'Groceries',
      schId: SCHEDULE,
      pos: 1,
      eventDate: '2026-06-20',
    });
  });
});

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

describe('computeReceiptSuggestions stage 2 (merchant learning) + batch top mapping', () => {
  const ACCOUNT = '77777777-7777-4777-8777-777777777777';
  const CATEGORY = '88888888-8888-4888-8888-888888888888';
  const ITEM = '99999999-9999-4999-8999-999999999999';
  const SCHEDULE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  // Same budget shape as the stage-3 block, but the sql stub also answers the
  // stage-2 "prior confirmations for this merchant" probe, so the learned
  // merchant suggestion and the bnk offer both fire (the item has no bnk).
  function merchantDeps() {
    const account = {
      id: ACCOUNT,
      bgt: BUDGET,
      nm: 'Checking',
      bal: 100000,
      sort: 1,
      upd: '2026-06-01T12:00:00.000Z',
    };
    const category = {
      id: CATEGORY,
      bgt: BUDGET,
      typ: 'E',
      nm: 'Groceries',
      sort: 1,
      upd: '2026-06-01T12:00:00.000Z',
    };
    const item = {
      id: ITEM,
      bgt: BUDGET,
      nm: 'Groceries',
      act: ACCOUNT,
      cat: CATEGORY,
      auto: false,
      sort: 1,
      sch: [{ id: SCHEDULE, amt: 5000, rep: false, on: '2026-06-20' }],
      upd: '2026-06-01T12:00:00.000Z',
    };
    return {
      sql: ((strings: TemplateStringsArray) => {
        const q = strings.join(' ');
        if (/SELECT EXISTS/.test(q) && /receipt_id/.test(q)) {
          return Promise.resolve([{ exists: false }]);
        }
        if (/FROM budgets b/.test(q)) {
          return Promise.resolve([{ currency: 'USD' }]);
        }
        if (/merchant_normalized/.test(q)) {
          return Promise.resolve([{ flow_id: ITEM, confirmations: '2' }]);
        }
        return Promise.resolve([]);
      }) as unknown as postgres.Sql,
      loadBudgetData: async () => ({
        flows: [item],
        changes: [],
        accounts: [account],
        categories: [category],
      }),
    } as unknown as Parameters<typeof computeReceiptSuggestions>[4];
  }

  it('emits the learned-merchant suggestion and the bnk offer with Flow wire keys', async () => {
    const { suggestions, bnkOffer } = await computeReceiptSuggestions(
      PG_USER,
      BUDGET,
      receipt(),
      undefined,
      merchantDeps(),
    );
    const merchantSuggestion = suggestions.find((s) => s.stage === 'merchant');
    expect(merchantSuggestion).toMatchObject({
      stage: 'merchant',
      confidence: 'high',
      autoAttach: true, // amount 5000 and date 2026-06-20 both agree
      flowId: ITEM,
      flowName: 'Groceries',
      schId: SCHEDULE,
    });
    // 2 confirmations, no bnk on the flow, receipt has a merchant -> offer.
    expect(bnkOffer).toEqual({
      flowId: ITEM,
      flowName: 'Groceries',
      merchant: 'Walmart',
    });
  });

  it('computeBatchMatchedEvents surfaces the strongest suggestion under the Flow wire keys', async () => {
    const matched = await computeBatchMatchedEvents(
      PG_USER,
      BUDGET,
      [receipt()],
      merchantDeps() as never,
    );
    expect(matched).toHaveLength(1);
    expect(matched[0].receiptId).toBe(RECEIPT);
    expect(matched[0].suggestion).toMatchObject({
      flowId: ITEM,
      flowName: 'Groceries',
    });
    expect(matched[0].suggestion).not.toHaveProperty('itemId');
  });
});
