/**
 * Unit coverage for the edit-path reconciliation guard (plan
 * 2026-07-05-receipt-card-polish-and-underparse-guard, G4): a user edit that
 * touches line items or the money totals sets `needs_review` from
 * `reconcileReceiptTotals` (needs_review = NOT reconciles) instead of blindly
 * clearing it, while a pure-metadata edit (rename only) keeps clearing review.
 *
 * The DB BEHAVIOUR is proven against a real database in
 * integration-tests/receipt-capture.test.ts (with a d585d0c6-shaped fixture);
 * this drives `updateReceiptFields` / `replaceLineItems` over the shared
 * dispatching `sql` stub (`support/receipt-edit-sql-stub.ts`), so the new lines
 * are exercised by the unit suite that diff-coverage reads (the integration
 * suite is not run under coverage). The stub echoes the bound flags into the
 * returned row, so each test asserts the ACTUAL computed values.
 *
 * The `user_corrected` flag these tests also observe is narrowed by I8/OD-1 and
 * has its own suite: `receipt-edit-corrected-flag.test.ts`.
 */

import { describe, it, expect } from 'bun:test';
import {
  BUDGET,
  PG_USER,
  RECEIPT,
  makeReceiptRow,
  stubbedReceiptRepo,
} from './support/receipt-edit-sql-stub';

// A d585d0c6-shaped under-parse: $157.83 subtotal + $1.08 tax = $158.91 total,
// but only 3 lines summing $12.64 were read (does not reconcile).
const UNDERPARSE = makeReceiptRow({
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

/** The stored rows a replace of three fresh lines produces (nothing before). */
const THREE_STORED_LINES = [
  { line_no: 1, total_price: 400, name_normalized: 'A' },
  { line_no: 2, total_price: 400, name_normalized: 'B' },
  { line_no: 3, total_price: 464, name_normalized: 'C' },
];

describe('ReceiptRepository edit-path reconciliation guard (G4)', () => {
  it('updateReceiptFields: a money edit that leaves the receipt un-summable keeps review', async () => {
    const { receipts, sawLineItemSelect } = stubbedReceiptRepo({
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
    const { receipts } = stubbedReceiptRepo({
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
    const { receipts, sawLineItemSelect } = stubbedReceiptRepo({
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
    const { receipts } = stubbedReceiptRepo({
      current: UNDERPARSE,
      lineRows: [],
      previousLines: [],
      nextLines: THREE_STORED_LINES,
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: 'GREAT VALUE WATER', tot: 400 },
      { line: 2, raw: 'KLEENEX', tot: 400 },
      { line: 3, raw: 'BANANAS', tot: 464 },
    ]);
    expect(out!.review).toBe(true);
    // Three lines where the receipt had none: the pool's view of this receipt
    // changed, so the manipulation guard fires (I8).
    expect(out!.corrected).toBe(true);
  });

  it('replaceLineItems: new lines that reconcile to the subtotal clear review', async () => {
    const { receipts } = stubbedReceiptRepo({
      current: UNDERPARSE,
      lineRows: [],
      previousLines: [],
      nextLines: THREE_STORED_LINES,
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: 'GV WATER', tot: 5000 },
      { line: 2, raw: 'KLX ML 4X', tot: 5000 },
      { line: 3, raw: 'BANANAS', tot: 5783 }, // 15783 = subtotal; +108 tax = total
    ]);
    expect(out!.review).toBe(false);
    expect(out!.corrected).toBe(true);
  });
});
