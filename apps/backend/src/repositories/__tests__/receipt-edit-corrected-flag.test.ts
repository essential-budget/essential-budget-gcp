/**
 * Unit coverage for what a line-items save does to `user_corrected`
 * (receipt identity layer I.0, decision I8 / owner decision OD-1).
 *
 * That flag is the community price pool's manipulation guard: the contribution
 * job excludes a corrected receipt entirely. It used to fire on ANY line save,
 * so correcting a misread product name withdrew the whole receipt from the
 * pool - for an edit whose only effect is a display name that never reaches
 * shared data. It now fires only when the save changed something the pool
 * reads, judged on the stored rows before and after the replace.
 *
 * Driven over the shared dispatching `sql` stub, which echoes the bound flag
 * back, so every assertion here is the value the repository actually computed.
 * The pair that matters most - a name-only save stays eligible while a money
 * save is withdrawn - is proven end to end against Postgres in
 * `integration-tests/receipt-contribution-name-edit.test.ts`.
 */

import { describe, it, expect } from 'bun:test';
import {
  BUDGET,
  PG_USER,
  RECEIPT,
  makeReceiptRow,
  stubbedReceiptRepo,
  type StubStoredLine,
} from './support/receipt-edit-sql-stub';

/** A receipt whose lines already sum, so `needs_review` never confuses a
 * `user_corrected` assertion. */
const SUMMING = makeReceiptRow({
  subtotal_amount: 297,
  tax_amount: 0,
  tip_amount: null,
  total_amount: 297,
  needs_review: false,
});

const SABRA = '040822346130';

/** One stored line, in the shape `SELECT * FROM receipt_line_items` returns. */
function stored(over: Partial<StubStoredLine> = {}): StubStoredLine {
  return {
    id: 'row-1',
    receipt_id: RECEIPT,
    budget_id: BUDGET,
    line_no: 1,
    raw_text: 'SBR 8OZ PN 040822346130 F 2.97 N',
    upc: SABRA,
    name_normalized: "Sweet Baby Ray's Barbecue Sauce",
    brand: null,
    product_canonical: 'condiments',
    quantity: '1.000',
    unit: 'ea',
    unit_price: 297,
    total_price: 297,
    is_discount: false,
    category_hint: 'Groceries',
    is_taxable: false,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-08-09T12:00:00.000Z'),
    ...over,
  };
}

/** The editor's save payload for the one line above. */
const SAVED_LINE = {
  line: 1,
  raw: 'SBR 8OZ PN 040822346130 F 2.97 N',
  upc: SABRA,
  nm: 'Sabra Roasted Pine Nut Hummus',
  prod: 'condiments',
  qty: 1,
  unit: 'ea',
  unitPrice: 297,
  tot: 297,
};

describe('replaceLineItems: a name-only correction keeps the receipt eligible', () => {
  it('does not set user_corrected when only the display name changed', async () => {
    const { receipts } = stubbedReceiptRepo({
      current: SUMMING,
      lineRows: [],
      previousLines: [stored()],
      // The replace regenerates the row, so id/created_at move as well; only
      // the name is a real difference.
      nextLines: [
        stored({
          id: 'row-2',
          created_at: new Date('2026-08-10T09:00:00.000Z'),
          name_normalized: 'Sabra Roasted Pine Nut Hummus',
        }),
      ],
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      SAVED_LINE,
    ]);
    expect(out!.corrected).toBe(false);
  });

  it('does not set user_corrected when the save changed nothing at all', async () => {
    const { receipts } = stubbedReceiptRepo({
      current: SUMMING,
      lineRows: [],
      previousLines: [stored()],
      nextLines: [stored({ id: 'row-2' })],
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { ...SAVED_LINE, nm: "Sweet Baby Ray's Barbecue Sauce" },
    ]);
    expect(out!.corrected).toBe(false);
  });
});

describe('replaceLineItems: an edit that reaches shared data still withdraws it', () => {
  const sharedChanges: Array<[string, Partial<StubStoredLine>]> = [
    ['the canonical product', { product_canonical: 'hummus' }],
    ['the quantity', { quantity: '2.000' }],
    ['the unit', { unit: 'oz' }],
    ['the unit price', { unit_price: 149 }],
    ['the line total', { total_price: 299 }],
    ['the discount flag', { is_discount: true }],
  ];

  for (const [label, change] of sharedChanges) {
    it(`sets user_corrected when the save changed ${label}`, async () => {
      const { receipts } = stubbedReceiptRepo({
        current: SUMMING,
        lineRows: [],
        previousLines: [stored()],
        nextLines: [stored({ id: 'row-2', ...change })],
      });
      const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
        SAVED_LINE,
      ]);
      expect(out!.corrected).toBe(true);
    });
  }

  it('sets user_corrected when a line was removed', async () => {
    const { receipts } = stubbedReceiptRepo({
      current: SUMMING,
      lineRows: [],
      previousLines: [stored(), stored({ id: 'row-b', line_no: 2 })],
      nextLines: [stored({ id: 'row-2' })],
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      SAVED_LINE,
    ]);
    expect(out!.corrected).toBe(true);
  });
});

describe('replaceLineItems: the flag is monotonic', () => {
  it('a name-only save never clears a correction an earlier edit recorded', async () => {
    // Otherwise a hand-typed price could be laundered back into the pool by a
    // second, innocent-looking save.
    const { receipts } = stubbedReceiptRepo({
      current: makeReceiptRow({ ...SUMMING, user_corrected: true }),
      lineRows: [],
      previousLines: [stored()],
      nextLines: [
        stored({
          id: 'row-2',
          name_normalized: 'Sabra Roasted Pine Nut Hummus',
        }),
      ],
    });
    const out = await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      SAVED_LINE,
    ]);
    expect(out!.corrected).toBe(true);
  });
});
