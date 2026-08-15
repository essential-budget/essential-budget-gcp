/**
 * Unit tests: does a line-items save change anything the community price pool
 * reads? (Receipt identity layer I.0, decision I8 / OD-1.)
 *
 * `user_corrected` is the pool's manipulation guard, and this diff is what
 * decides whether a save trips it. Getting it wrong in one direction costs a
 * user their contribution for fixing a typo; getting it wrong in the other
 * lets a hand-typed price into another household's data, so the fail-safe
 * direction is asserted here explicitly: a column nobody has exempted counts.
 */

import { describe, it, expect } from 'bun:test';
import {
  lineSaveChangesSharedData,
  NON_SHARED_LINE_COLUMNS,
  type StoredReceiptLine,
} from '../receipt-shared-data-diff';

/** A stored line with every column `receipt_line_items` holds today. */
function storedLine(over: Partial<StoredReceiptLine> = {}): StoredReceiptLine {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    receipt_id: '22222222-2222-4222-8222-222222222222',
    budget_id: '33333333-3333-4333-8333-333333333333',
    line_no: 1,
    raw_text: 'SBR 8OZ PN 040822346130 F 2.97 N',
    upc: '040822346130',
    name_normalized: "Sweet Baby Ray's Barbecue Sauce",
    brand: "Sweet Baby Ray's",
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
    search_vector: "'8oz':2 'pn':3 'sbr':1",
    created_at: new Date('2026-08-09T12:00:00.000Z'),
    // Migration 140: where this line's measure came from, and therefore whether
    // it may normalize a community fact at all (R14, B10).
    size_provenance: 'model_guessed',
    ...over,
  };
}

describe('lineSaveChangesSharedData: the name is free (I8)', () => {
  it('a name-only correction does not reach shared data', () => {
    const before = [storedLine()];
    const after = [
      storedLine({
        // The replace regenerates the row, so the identity columns move too.
        id: '44444444-4444-4444-8444-444444444444',
        created_at: new Date('2026-08-10T09:30:00.000Z'),
        name_normalized: 'Sabra Roasted Pine Nut Hummus',
        search_vector: "'8oz':2 'pn':3 'sbr':1",
      }),
    ];
    expect(lineSaveChangesSharedData(before, after)).toBe(false);
  });

  it('a save that changed nothing at all does not reach shared data', () => {
    // Opening the editor and pressing Save must not withdraw the receipt.
    const before = [storedLine(), storedLine({ line_no: 2, upc: null })];
    const after = [
      storedLine({ id: 'new-a', created_at: new Date() }),
      storedLine({
        line_no: 2,
        upc: null,
        id: 'new-b',
        created_at: new Date(),
      }),
    ];
    expect(lineSaveChangesSharedData(before, after)).toBe(false);
  });

  it('a name correction on one line of several leaves the rest alone', () => {
    const before = [storedLine(), storedLine({ line_no: 2, upc: null })];
    const after = [
      storedLine({ id: 'new-a', name_normalized: 'Sabra Hummus' }),
      storedLine({ line_no: 2, upc: null, id: 'new-b' }),
    ];
    expect(lineSaveChangesSharedData(before, after)).toBe(false);
  });

  it('the lines may come back in a different order', () => {
    const before = [storedLine(), storedLine({ line_no: 2, total_price: 897 })];
    const after = [
      storedLine({ line_no: 2, total_price: 897, id: 'new-b' }),
      storedLine({ id: 'new-a' }),
    ];
    expect(lineSaveChangesSharedData(before, after)).toBe(false);
  });
});

describe('lineSaveChangesSharedData: what the pool aggregates on', () => {
  // The contribution job reads exactly these per line
  // (receipt-contribution.job.ts): a change in any of them re-prices a fact.
  const poolColumns: Array<[string, unknown]> = [
    ['product_canonical', 'hummus'],
    ['taxonomy_version', 2],
    ['quantity', '2.000'],
    ['unit', 'oz'],
    ['unit_price', 149],
    ['total_price', 299],
    ['is_discount', true],
  ];

  for (const [column, changed] of poolColumns) {
    it(`a change to ${column} withdraws the receipt`, () => {
      expect(
        lineSaveChangesSharedData(
          [storedLine()],
          [storedLine({ id: 'new-a', [column]: changed })],
        ),
      ).toBe(true);
    });
  }

  it('clearing a name, which also clears the canonical product, withdraws it', () => {
    // `insertLineItems` nulls `product_canonical` for a line with no usable
    // name, so this LOOKS name-only in the payload and is not in the database.
    // Comparing stored rows is what makes that visible.
    expect(
      lineSaveChangesSharedData(
        [storedLine()],
        [
          storedLine({
            id: 'new-a',
            name_normalized: null,
            product_canonical: null,
          }),
        ],
      ),
    ).toBe(true);
  });

  it('adding a line withdraws the receipt', () => {
    expect(
      lineSaveChangesSharedData(
        [storedLine()],
        [storedLine(), storedLine({ line_no: 2, total_price: 897 })],
      ),
    ).toBe(true);
  });

  it('removing a line withdraws the receipt', () => {
    expect(
      lineSaveChangesSharedData(
        [storedLine(), storedLine({ line_no: 2, total_price: 897 })],
        [storedLine()],
      ),
    ).toBe(true);
  });

  it('replacing a line with a different one of the same count withdraws it', () => {
    expect(
      lineSaveChangesSharedData(
        [storedLine(), storedLine({ line_no: 2, total_price: 897 })],
        [storedLine(), storedLine({ line_no: 2, total_price: 898 })],
      ),
    ).toBe(true);
  });

  it('two identical lines are interchangeable, but three are not two', () => {
    // A receipt can print one product twice; the multiset compare must not
    // collapse them, or deleting the duplicate would look like no change.
    expect(
      lineSaveChangesSharedData([storedLine(), storedLine()], [storedLine()]),
    ).toBe(true);
  });
});

describe('lineSaveChangesSharedData: fail-safe by default', () => {
  it('a column nobody exempted counts as shared-reaching', () => {
    // The guard against the next migration: a new `receipt_line_items` column
    // participates until someone deliberately argues it cannot reach the pool.
    expect(
      lineSaveChangesSharedData(
        [storedLine({ some_future_column: 'a' })],
        [storedLine({ id: 'new-a', some_future_column: 'b' })],
      ),
    ).toBe(true);
  });

  it('exempts only the columns it can justify', () => {
    // Pinned so that widening the exemption set is a deliberate edit here, not
    // a quiet line in a diff: each of these is regenerated by the replace, is
    // constant across the compared rows, is derived from columns that are
    // themselves compared, or is the name OD-1 freed.
    expect([...NON_SHARED_LINE_COLUMNS].sort()).toEqual([
      'budget_id',
      'created_at',
      'id',
      'name_normalized',
      'receipt_id',
      'search_vector',
    ]);
  });

  it('an empty receipt on both sides is no change', () => {
    expect(lineSaveChangesSharedData([], [])).toBe(false);
  });

  it('a timestamp column compares by instant, not by object identity', () => {
    // The driver hands back a distinct Date per row, so an object compare
    // would report every save as a change. `created_at` is exempt; this proves
    // the reduction works for a compared timestamp column too.
    expect(
      lineSaveChangesSharedData(
        [storedLine({ priced_at: new Date('2026-08-09T12:00:00.000Z') })],
        [
          storedLine({
            id: 'new-a',
            priced_at: new Date('2026-08-09T12:00:00.000Z'),
          }),
        ],
      ),
    ).toBe(false);
    expect(
      lineSaveChangesSharedData(
        [storedLine({ priced_at: new Date('2026-08-09T12:00:00.000Z') })],
        [
          storedLine({
            id: 'new-a',
            priced_at: new Date('2026-08-10T12:00:00.000Z'),
          }),
        ],
      ),
    ).toBe(true);
  });
});

/**
 * The column that decides whether the line contributes at all (barcode identity
 * C.4, migration 140, R14 / decision B10).
 *
 * `size_provenance` is never named in the exemption list, so it participates by
 * construction. That is asserted rather than assumed here, because the whole
 * value of the exemption-list design is that a column added later is protected
 * with nobody having remembered to protect it - and an untested "by
 * construction" is how that quietly stops being true.
 */
describe('size_provenance reaches shared data (C.4)', () => {
  it('is not exempt', () => {
    expect(NON_SHARED_LINE_COLUMNS.has('size_provenance')).toBe(false);
  });

  it('a save that changes only the size provenance is a shared-data change', () => {
    // Same measure, different claim about where it came from: a line whose size
    // a person typed prices identically to one a camera read, and only one of
    // them may leave the budget. The pool must re-evaluate the receipt.
    expect(
      lineSaveChangesSharedData(
        [storedLine({ size_provenance: 'model_guessed' })],
        [storedLine({ id: 'new-a', size_provenance: 'typed' })],
      ),
    ).toBe(true);
  });

  it('an unchanged size provenance is not a change', () => {
    expect(
      lineSaveChangesSharedData(
        [storedLine({ size_provenance: 'camera_read' })],
        [storedLine({ id: 'new-a', size_provenance: 'camera_read' })],
      ),
    ).toBe(false);
  });
});
