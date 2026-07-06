/**
 * Unit coverage for the edit-path reconciliation guard (plan
 * 2026-07-05-receipt-card-polish-and-underparse-guard, G4): a user edit that
 * touches line items or the money totals sets `needs_review` from
 * `reconcileReceiptTotals` (needs_review = NOT reconciles) instead of blindly
 * clearing it, while a pure-metadata edit (rename only) keeps clearing review.
 *
 * The DB BEHAVIOUR is proven against a real database in
 * integration-tests/receipt-capture.test.ts (with a d585d0c6-shaped fixture);
 * this drives `updateReceiptFields` / `replaceLineItems` / `clarifyLineProducts`
 * over a dispatching `sql` stub (a `transactionClient` makes
 * `executeInTransaction` run the body inline) so the new lines are exercised by
 * the unit suite that diff-coverage reads (the integration suite is not run
 * under coverage). The stub echoes the bound `needs_review` value into the
 * returned row, so each test asserts the ACTUAL computed flag, not a canned one.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptRepository } from '../receipt.repository';
import type { ReceiptRow } from '../receipt.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';

/** A complete receipt row with the money totals a test wants to reconcile. */
function makeRow(over: Partial<ReceiptRow> = {}): ReceiptRow {
  return {
    id: RECEIPT,
    budget_id: BUDGET,
    schedule_id: null,
    position: null,
    history_id: null,
    attach_mode: null,
    matched_transaction_hash: null,
    paid_from_account_id: null,
    dismissed_reconciliation_hashes: [],
    parse_status: 'C',
    parse_error: null,
    merchant_raw: 'Walmart',
    merchant_normalized: 'WALMART',
    store_address_raw: null,
    store_city: null,
    store_state: null,
    store_postal: null,
    store_country: 'US',
    receipt_date: new Date('2026-06-08T12:00:00.000Z'),
    subtotal_amount: null,
    tax_amount: null,
    tip_amount: null,
    total_amount: null,
    currency: 'USD',
    image_path: null,
    thumbnail_path: null,
    image_phash: null,
    image_sha256: null,
    line_item_count: 3,
    parse_model: 'gemini-3.5-flash',
    parse_confidence: 0.5,
    user_corrected: false,
    fingerprint: 'fp-x',
    needs_review: true,
    created_by_user_id: PG_USER,
    image_segment_count: null,
    capture_method: null,
    is_pdf: null,
    upload_batch_id: null,
    duplicate_of_receipt_id: null,
    adjusts_receipt_id: null,
    created_at: new Date(),
    updated_at: new Date(),
    version: 2,
    ...over,
  } as ReceiptRow;
}

interface StubConfig {
  current: ReceiptRow;
  /** Rows the `SELECT total_price, is_discount FROM receipt_line_items` returns. */
  lineRows: Array<{ total_price: number; is_discount: boolean }>;
}

/**
 * A dispatching sql stub. The final `UPDATE receipts r ... needs_review =
 * ${needsReview} ... RETURNING r.*` binds `needsReview` as its ONLY boolean
 * value (user_corrected = true is a SQL literal), so the stub echoes that bound
 * boolean into the returned row's `needs_review`. `sawLineItemSelect` records
 * whether the reconciliation line-items read ran, so the pure-metadata test can
 * prove it did NOT.
 */
function stub(cfg: StubConfig): {
  sql: postgres.TransactionSql;
  sawLineItemSelect: () => boolean;
} {
  let selectedLines = false;
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    // The final receipt UPDATE (has `needs_review = ${...}` in its SET clause):
    // echo the bound boolean back as the row's needs_review.
    if (/needs_review\s*=/.test(q) && /RETURNING r\.\*/.test(q)) {
      const bound = values.find((v) => typeof v === 'boolean');
      // Mirror the real UPDATE: user_corrected = true (a SQL literal) and
      // needs_review = the bound value the method computed.
      return Promise.resolve([
        makeRow({
          ...cfg.current,
          user_corrected: true,
          needs_review: bound as boolean,
          version: 3,
        }),
      ]);
    }
    // insertLineItems' per-line INSERT ... RETURNING id.
    if (/INSERT INTO receipt_line_items/.test(q))
      return Promise.resolve([{ id: 'li-x' }]);
    // insertLineItems' denormalized-count UPDATE (no needs_review, no RETURNING).
    if (/UPDATE receipts r/.test(q)) return Promise.resolve([]);
    // replaceLineItems' bulk DELETE, clarify's per-line UPDATE.
    if (/DELETE FROM receipt_line_items/.test(q)) return Promise.resolve([]);
    if (/UPDATE receipt_line_items/.test(q)) return Promise.resolve([]);
    // The reconciliation line-items read.
    if (/total_price, is_discount FROM receipt_line_items/.test(q)) {
      selectedLines = true;
      return Promise.resolve(cfg.lineRows);
    }
    // The initial FOR UPDATE read of the receipt.
    if (/FROM receipts r/.test(q)) return Promise.resolve([cfg.current]);
    return Promise.resolve([]);
  };
  return {
    sql: fn as unknown as postgres.TransactionSql,
    sawLineItemSelect: () => selectedLines,
  };
}

function repo(cfg: StubConfig) {
  const s = stub(cfg);
  return {
    receipts: createReceiptRepository({
      transactionClient: s.sql,
      firebaseUid: 'fb-uid',
      correlationId: 'cid',
      eventQueue: [],
    }),
    sawLineItemSelect: s.sawLineItemSelect,
  };
}

// A d585d0c6-shaped under-parse: $157.83 subtotal + $1.08 tax = $158.91 total,
// but only 3 lines summing $12.64 were read (does not reconcile).
const UNDERPARSE = makeRow({
  subtotal_amount: 15783,
  tax_amount: 108,
  tip_amount: null,
  total_amount: 15891,
});
const UNDERPARSE_LINES = [
  { total_price: 400, is_discount: false },
  { total_price: 400, is_discount: false },
  { total_price: 464, is_discount: false },
];

describe('ReceiptRepository edit-path reconciliation guard (G4)', () => {
  it('updateReceiptFields: a money edit that leaves the receipt un-summable keeps review', async () => {
    const { receipts, sawLineItemSelect } = repo({
      current: UNDERPARSE,
      lineRows: UNDERPARSE_LINES,
    });
    const out = await receipts.updateReceiptFields(PG_USER, BUDGET, RECEIPT, {
      tax: 200, // touches money -> reconciliation runs; lines still don't sum
    });
    expect(sawLineItemSelect()).toBe(true);
    expect(out!.review).toBe(true);
    expect(out!.corrected).toBe(true);
  });

  it('updateReceiptFields: a money edit that reconciles the totals clears review', async () => {
    const { receipts } = repo({
      current: UNDERPARSE,
      lineRows: UNDERPARSE_LINES,
    });
    // Correct the printed totals down to the $12.64 actually read -> reconciles.
    const out = await receipts.updateReceiptFields(PG_USER, BUDGET, RECEIPT, {
      sub: 1264,
      tax: 0,
      tot: 1264,
    });
    expect(out!.review).toBe(false);
    expect(out!.corrected).toBe(true);
  });

  it('updateReceiptFields: a pure-metadata edit clears review without reading line items', async () => {
    const { receipts, sawLineItemSelect } = repo({
      current: UNDERPARSE, // could never reconcile, yet a rename still clears
      lineRows: UNDERPARSE_LINES,
    });
    const out = await receipts.updateReceiptFields(PG_USER, BUDGET, RECEIPT, {
      mer: 'Walmart Supercenter',
    });
    expect(sawLineItemSelect()).toBe(false); // no reconciliation on a rename
    expect(out!.review).toBe(false);
    expect(out!.corrected).toBe(true);
  });

  it('replaceLineItems: new lines that do not sum to the subtotal keep review (d585d0c6)', async () => {
    const { receipts } = repo({ current: UNDERPARSE, lineRows: [] });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: 'GREAT VALUE WATER', tot: 400 },
      { line: 2, raw: 'KLEENEX', tot: 400 },
      { line: 3, raw: 'BANANAS', tot: 464 },
    ]);
    expect(out!.review).toBe(true);
    expect(out!.corrected).toBe(true);
  });

  it('replaceLineItems: new lines that reconcile to the subtotal clear review', async () => {
    const { receipts } = repo({ current: UNDERPARSE, lineRows: [] });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: 'GV WATER', tot: 5000 },
      { line: 2, raw: 'KLX ML 4X', tot: 5000 },
      { line: 3, raw: 'BANANAS', tot: 5783 }, // 15783 = subtotal; +108 tax = total
    ]);
    expect(out!.review).toBe(false);
    expect(out!.corrected).toBe(true);
  });

  it('clarifyLineProducts: renaming an under-parse it cannot reconcile keeps review', async () => {
    const { receipts, sawLineItemSelect } = repo({
      current: UNDERPARSE,
      lineRows: UNDERPARSE_LINES,
    });
    const out = await receipts.clarifyLineProducts(PG_USER, BUDGET, RECEIPT, [
      { id: 'li-2', nm: 'Kleenex Ultra Soft', prod: 'facial tissue' },
    ]);
    expect(sawLineItemSelect()).toBe(true);
    expect(out!.review).toBe(true);
    expect(out!.corrected).toBe(true);
  });
});
