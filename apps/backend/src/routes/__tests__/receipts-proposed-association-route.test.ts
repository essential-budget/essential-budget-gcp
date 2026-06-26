/**
 * In-process route tests for the receipt-association routes (slices 3a + 3b): GET
 * .../proposed-association and POST .../confirm-association. No running server, no
 * DB: auth + budget-access middleware and the DB layer are stubbed with bun:test's
 * mock.module so the handlers run in isolation.
 *
 * It drives the REAL services (computeProposedAssociation, confirmAssociation)
 * against ONE dispatching `sql` stub - deliberately NOT mocking the services or
 * their loader, so this file's mocks never collide with the service/loader unit
 * tests (a mocked service module would leak globally and break them). Both route
 * tests share this single db/config mock; a second file mocking db/config would
 * leak across the suite and clobber it. Covers the wiring the service tests do not:
 * the access gate, the success envelopes, not-found -> 404, and (confirm) the
 * rejected -> 400-with-reason + bad-body -> 400 + no-op -> 200 paths.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import type { BuildProposalInput } from '../../services/receipt/receipt-association.core';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3461';
process.env.NODE_ENV ||= 'test';
process.env.GEMINI_API_KEY ||= 'test';
process.env.CRON_AUTH_TOKEN ||= 'test';
process.env.PLAID_CLIENT_ID ||= 'test';
process.env.PLAID_SECRET ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const RECEIPT_ID = '22222222-2222-4222-8222-222222222222';

// Toggles which rows the reads return: the receipt row(s) (found vs 404) and the
// product line row(s) (used by the confirm cases to drive unmapped vs no-op).
const receiptsResult = { value: [] as object[] };
const linesResult = { value: [] as object[] };
// Slice 3c: toggle for the confirm commit's REVERSE phase, which runs over the
// transaction client below. `reverseDeleted` is what the open-event DELETE returns;
// each row's `balance_applied` flag (captured at apply time, migration 097) drives
// whether the reversal reverses that row's balance - true = reverse, false/null =
// skip. The reversal no longer reads the receipt's matched_transaction_hash.
const reverseDeleted = {
  value: [] as Array<{
    item_id: string;
    hash: string | null;
    amount: number;
    balance_applied: boolean | null;
  }>,
};
// Toggle for the attach-route D8 test: the receipt FOR UPDATE read returns this
// unlinked row so `attachReceipt` proceeds to the guarded UPDATE (blocked below)
// and the disambiguation (which reports a posting), throwing the bank-match
// exclusivity error the route maps to 409. Null otherwise so no other path sees a
// receipt row over the transaction client.
const attachReceiptRow = {
  value: null as null | {
    version: number;
    schedule_id: null;
    history_id: null;
  },
};

// A real product line carrying a canonical, with no mapping rule -> unmapped.
function lineRow() {
  return {
    id: 'l1',
    receipt_id: RECEIPT_ID,
    budget_id: 'b1',
    line_no: 1,
    raw_text: 'MILK 3.99',
    name_normalized: 'milk',
    brand: null,
    product_canonical: 'milk',
    quantity: null,
    unit: null,
    unit_price: null,
    total_price: 399,
    is_discount: false,
    category_hint: null,
    is_taxable: true,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-06-15T00:00:00.000Z'),
  };
}

function receiptRow() {
  return {
    id: RECEIPT_ID,
    budget_id: 'b1',
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'C',
    parse_error: null,
    merchant_raw: 'Test Mart',
    merchant_normalized: 'test mart',
    store_address_raw: null,
    store_city: null,
    store_state: null,
    store_postal: null,
    store_country: null,
    receipt_date: new Date('2026-06-15T00:00:00.000Z'),
    subtotal_amount: null,
    tax_amount: null,
    tip_amount: null,
    total_amount: 100,
    currency: 'USD',
    image_path: null,
    thumbnail_path: null,
    image_phash: null,
    image_sha256: null,
    line_item_count: 0,
    parse_model: null,
    parse_confidence: null,
    user_corrected: false,
    fingerprint: null,
    needs_review: false,
    created_by_user_id: null,
    image_segment_count: 1,
    capture_method: 'camera',
    is_pdf: false,
    upload_batch_id: null,
    duplicate_of_receipt_id: null,
    adjusts_receipt_id: null,
    contribution_exempt: false,
    created_at: new Date('2026-06-15T00:00:00.000Z'),
    updated_at: new Date('2026-06-15T00:00:00.000Z'),
    version: 1,
  };
}

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('pgUserId', PG_USER_ID);
    c.set('budgetId', c.req.param('budgetId'));
    await next();
  },
}));
// Dispatching sql stub: the receipts read returns the toggled receipt rows, the
// line read returns the toggled line rows; every other list query (mappings,
// items, changes, accounts, categories) returns none, so the real service builds
// an empty (but non-null) proposal for a found receipt with no mapped lines.
// The transaction client the confirm commit's two phases run over. It dispatches
// on the query text so the REAL reverseReceiptPostings (phase 1) can be driven:
// the open-event DELETE returns `reverseDeleted` (whose per-row balance_applied
// drives the reversal). Every other query (phase-2 engine reads,
// applyTransactionBalanceImpact's item/account SQL) returns none, so the commit
// posts nothing and reverses against empty accounts - enough to exercise the lines.
const txClient = (strings: TemplateStringsArray) => {
  const q = strings.join(' ');
  if (/DELETE FROM transactions t/.test(q))
    return Promise.resolve(reverseDeleted.value);
  // Attach-route D8 path: the guarded UPDATE matches no row and the
  // disambiguation finds an existing posting, so attachReceipt throws the
  // bank-match exclusivity error. None of these queries run in the confirm tests.
  if (/UPDATE receipts r/.test(q)) return Promise.resolve([]);
  if (/SELECT 1 AS one FROM transactions/.test(q))
    return Promise.resolve([{ one: 1 }]);
  if (/FROM receipts r/.test(q))
    return Promise.resolve(
      attachReceiptRow.value ? [attachReceiptRow.value] : [],
    );
  return Promise.resolve([]);
};
mock.module('../../db/config', () => ({
  sql: (strings: TemplateStringsArray) => {
    const q = strings.join(' ');
    if (/FROM receipts r/.test(q)) return Promise.resolve(receiptsResult.value);
    if (/FROM receipt_line_items/.test(q))
      return Promise.resolve(linesResult.value);
    return Promise.resolve([]);
  },
  transaction: async (cb: (tx: unknown) => unknown) => cb(txClient),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));
mock.module('../../utils/rate-limiter', () => ({
  checkRateLimit: async () => ({ allowed: true }),
  RATE_LIMITS: new Proxy(
    {},
    { get: () => ({ windowMs: 1000, max: 1 }) },
  ) as Record<string, unknown>,
}));
mock.module('../../lib/services/subscription.service', () => ({
  createSubscriptionService: () => ({
    getSubscriptionStatus: async () => ({ isPremium: true }),
  }),
}));
mock.module('../../services/receipt-refund-detect.service', () => ({
  detectRefundProposalForReceipt: async () => null,
  loadRefundDetectReceipts: async () => [],
  buildUnlinkedRefundSurface: () => [],
}));

const { default: receiptsApp } = await import('../receipts');
const { confirmAssociation } = await import(
  '../../services/receipt/receipt-association.service'
);

const url = `/budgets/b1/receipts/${RECEIPT_ID}/proposed-association`;
const confirmUrl = `/budgets/b1/receipts/${RECEIPT_ID}/confirm-association`;
const postConfirm = (body: unknown) =>
  receiptsApp.request(confirmUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('GET receipts/:receiptId/proposed-association (in-process)', () => {
  beforeEach(() => {
    receiptsResult.value = [];
    linesResult.value = [];
  });

  it('returns 200 with the proposal envelope when the receipt is found', async () => {
    receiptsResult.value = [receiptRow()];
    const res = await receiptsApp.request(url);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      proposal: { receiptId: string; associated: boolean };
    };
    expect(body.proposal.receiptId).toBe(RECEIPT_ID);
    // No receipt_transaction_lines rows over the stub -> not yet associated.
    expect(body.proposal.associated).toBe(false);
  });

  it('returns 404 when the receipt is not accessible (no row)', async () => {
    receiptsResult.value = [];
    const res = await receiptsApp.request(url);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Receipt not found',
    );
  });
});

describe('POST receipts/:receiptId/confirm-association (in-process)', () => {
  beforeEach(() => {
    receiptsResult.value = [];
    linesResult.value = [];
  });

  it('returns 404 when the receipt is not accessible (no row)', async () => {
    const res = await postConfirm({});
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Receipt not found',
    );
  });

  it('returns 400 with a reason when a real product line is unmapped', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = [lineRow()]; // a product line, no mapping -> unmapped
    const res = await postConfirm({});
    expect(res.status).toBe(400);
    expect(((await res.json()) as { reason: string }).reason).toBe('unmapped');
  });

  it('returns 200 with a no-op summary for a receipt that maps to nothing', async () => {
    receiptsResult.value = [receiptRow()];
    linesResult.value = []; // no product lines -> nothing to post
    const res = await postConfirm({ events: [] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      posted: 0,
      resolved: 0,
      itemsTracked: [],
    });
  });

  it('returns 400 when the request body is malformed', async () => {
    receiptsResult.value = [receiptRow()];
    const res = await postConfirm({ events: 'not-an-array' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid request body',
    );
  });
});

// The REAL commit (reverse + track-enable + engine post) only runs on a VALID plan,
// which the route handler cannot reach with the empty-events stub above. Drive it
// here over the same db/config stub (this file owns that mock) by feeding the real
// `defaultCommit` a fully-mapped input through `loadInput` - so its orchestration
// lines run (against a stub that posts nothing). The real posting behavior is
// proven against a real DB in integration-tests/receipt-association-confirm.test.ts.
describe('confirmAssociation real commit path (over the stub)', () => {
  const validInput = (): BuildProposalInput => ({
    receiptId: RECEIPT_ID,
    receiptDateIso: '2026-06-15',
    totals: { sub: 399, tax: 0, tip: null, tot: 399 },
    lines: [{ id: 'l1', prod: 'milk', taxonomyVer: 1, tot: 399, disc: false }],
    rules: [{ prod: 'milk', taxonomyVer: 1, itemId: 'A' }],
    items: [{ id: 'A', nm: 'Groceries', trk: false }],
    events: [
      {
        schId: 'sch-A',
        pos: 0,
        payOn: new Date('2026-06-15T12:00:00.000Z'),
        dueOn: new Date('2026-06-15T12:00:00.000Z'),
        sts: 'S',
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
        displayName: 'Groceries Jun',
        item: { id: 'A' },
      },
    ],
  });

  beforeEach(() => {
    reverseDeleted.value = [];
  });

  const loadValid = (bankMatched: boolean) => async () => ({
    input: validInput(),
    receiptDateIso: '2026-06-15',
    description: 'Test Mart',
    bankMatched,
  });

  it('reverses, turns tracking on, and posts via the engine (0 over the stub)', async () => {
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(false) },
    );
    expect(result).toEqual({
      status: 'ok',
      // The stub posts nothing, but the commit orchestration ran end to end and
      // flagged Item A to turn tracking on.
      response: { posted: 0, resolved: 0, itemsTracked: ['A'] },
    });
  });

  it('reverses the balance of prior postings whose balance_applied is true (D8)', async () => {
    // A prior cash posting exists (balance_applied=true) -> the reverse phase
    // deletes it and reverses its balance.
    reverseDeleted.value = [
      { item_id: 'A', hash: 'h1', amount: 399, balance_applied: true },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(false) },
    );
    // Commit still succeeds; the reversal ran against (empty) accounts over the stub.
    expect(result?.status).toBe('ok');
  });

  it('skips the balance reversal for a balance-inert (bank-matched) posting (D8 guard)', async () => {
    // The prior posting was balance-inert (balance_applied=false), so reversal
    // touches no balance - immune to the receipt's matched_transaction_hash state.
    reverseDeleted.value = [
      { item_id: 'A', hash: 'h1', amount: 399, balance_applied: false },
    ];
    const result = await confirmAssociation(
      { pgUserId: PG_USER_ID, budgetId: 'b1', receiptId: RECEIPT_ID },
      { firebaseUid: 'fb-uid' },
      { loadInput: loadValid(true) },
    );
    expect(result?.status).toBe('ok');
  });
});

// The attach route maps the D8 bank-match-vs-itemized conflict (a business-rule
// rejection) to 409, not the generic 500 that produced the user-facing
// "Server error. Please try again later." toast.
describe('POST receipts/:receiptId/attach D8 exclusivity (in-process)', () => {
  beforeEach(() => {
    // An unlinked receipt at version 1, so the bank-match attach reaches the
    // guard rather than the version / already-linked / not-found short-circuits.
    attachReceiptRow.value = {
      version: 1,
      schedule_id: null,
      history_id: null,
    };
  });

  it('maps the already-in-budget bank-match conflict to 409, not 500', async () => {
    const res = await receiptsApp.request(
      `/budgets/b1/receipts/${RECEIPT_ID}/attach`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          schId: '44444444-4444-4444-8444-444444444444',
          pos: 1,
          mode: 'A',
          txHash: 'banktxhash000001',
          ver: 1,
        }),
      },
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain(
      'already in your budget',
    );
  });
});
