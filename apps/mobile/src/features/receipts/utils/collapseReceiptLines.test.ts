import { describe, it, expect } from 'vitest';
import type { ProposedLine } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  collapseMembers,
  collapseReceiptLines,
  groupDisplay,
  memberAmount,
  printedCodeMatchesGtin,
  resolveScan,
  sentenceCase,
  type CollapsedReceiptLine,
  type GroupMemberEntry,
  type ScannedLine,
} from './collapseReceiptLines';

function line(
  p: Partial<ProposedLine> & { id: string; tot: number },
): ProposedLine {
  return { taxonomyVer: 1, ...p };
}

describe('collapseReceiptLines', () => {
  it('returns an empty list for no lines', () => {
    expect(collapseReceiptLines([])).toEqual([]);
  });

  it('leaves a distinct line as a single-count group (no quantity)', () => {
    const out = collapseReceiptLines([
      line({ id: 'a', nm: 'Organic Carrots', prod: 'carrots', tot: 262 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'a',
      nm: 'Organic Carrots',
      prod: 'carrots',
      count: 1,
      unit: 262,
      total: 262,
      ids: ['a'],
    });
  });

  it('merges identical copies into one group with a quantity and summed total', () => {
    const out = collapseReceiptLines([
      line({ id: 'a1', nm: 'Organic Avocado', prod: 'avocado', tot: 436 }),
      line({ id: 'a2', nm: 'Organic Avocado', prod: 'avocado', tot: 436 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'a1',
      nm: 'Organic Avocado',
      count: 2,
      unit: 436,
      total: 872,
      ids: ['a1', 'a2'],
    });
  });

  it('combines the total as a sum of cents (never unit * count drift)', () => {
    // Three at 116c -> 348c. Summing the stored cents must equal the bucket math.
    const out = collapseReceiptLines([
      line({ id: 't1', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't2', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't3', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
    ]);
    expect(out[0].count).toBe(3);
    expect(out[0].total).toBe(348);
  });

  it('groups non-adjacent duplicates and emits each group at its first position', () => {
    const out = collapseReceiptLines([
      line({ id: 't1', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b1', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
      line({ id: 't2', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 't3', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b2', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
    ]);
    expect(out.map((g) => [g.nm, g.count, g.total])).toEqual([
      ['Triple Bean', 3, 348],
      ['Black Beans', 2, 232],
    ]);
    expect(out[0].ids).toEqual(['t1', 't2', 't3']);
    expect(out[1].ids).toEqual(['b1', 'b2']);
  });

  it('merges the same product at different prices with a null unit (no fake "n x unit")', () => {
    // The mapping rule is per-product: both copies map and move together, so
    // they must render as ONE group. Mixed prices cannot honestly show a unit
    // price, so `unit` goes null and the caller lists the member lines.
    const out = collapseReceiptLines([
      line({ id: 'a1', nm: 'Avocado', prod: 'avocado', tot: 436 }),
      line({ id: 'a2', nm: 'Avocado', prod: 'avocado', tot: 300 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      prod: 'avocado',
      count: 2,
      unit: null,
      total: 736,
      ids: ['a1', 'a2'],
    });
  });

  it('merges differently-printed lines that share a canonical (the rule moves both)', () => {
    // "Face Tissue" and "Great Value 250 Family Facial Tissue" both
    // canonicalize to `facial tissue`: one rule, one group.
    const out = collapseReceiptLines([
      line({ id: 'f1', nm: 'Face Tissue', prod: 'facial tissue', tot: 224 }),
      line({
        id: 'f2',
        nm: 'Great Value 250 Family Facial Tissue',
        prod: 'facial tissue',
        tot: 226,
      }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      prod: 'facial tissue',
      count: 2,
      unit: null,
      total: 450,
      ids: ['f1', 'f2'],
    });
    expect(out[0].lines.map((l) => l.nm)).toEqual([
      'Face Tissue',
      'Great Value 250 Family Facial Tissue',
    ]);
  });

  it('does NOT merge the same canonical across taxonomy versions', () => {
    // The rule identity is (canonical, taxonomy version); a re-canonicalized
    // receipt's lines must not ride an old version's rule.
    const out = collapseReceiptLines([
      line({ id: 'v1', nm: 'Milk', prod: 'milk', taxonomyVer: 1, tot: 399 }),
      line({ id: 'v2', nm: 'Milk', prod: 'milk', taxonomyVer: 2, tot: 399 }),
    ]);
    expect(out).toHaveLength(2);
  });

  it('does NOT merge different products that share a price', () => {
    const out = collapseReceiptLines([
      line({ id: 't', nm: 'Triple Bean', prod: 'triple-bean', tot: 116 }),
      line({ id: 'b', nm: 'Black Beans', prod: 'black-beans', tot: 116 }),
    ]);
    expect(out).toHaveLength(2);
  });

  it('falls back to the display name when there is no canonical product key', () => {
    const out = collapseReceiptLines([
      line({ id: 'x1', nm: 'Face Tissue', tot: 224 }),
      line({ id: 'x2', nm: 'Face Tissue', tot: 224 }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ nm: 'Face Tissue', count: 2, total: 448 });
  });

  it('keeps a prod-tagged line and a name-only line separate even when they look alike', () => {
    // One copy canonicalized, one not: grouping by prod-vs-name keeps mapping
    // correct (the name-only copy has no mapping key to ride the other).
    const out = collapseReceiptLines([
      line({ id: 'm1', nm: 'MILK', prod: 'milk', tot: 399 }),
      line({ id: 'm2', nm: 'MILK', tot: 399 }),
    ]);
    expect(out).toHaveLength(2);
  });

  it('printed mode keeps same-canonical lines separate when their printed rows differ', () => {
    // Read-only has no mapping affordances, so the receipt shows its printed
    // lines as-is; the canonical grouping applies only in edit mode.
    const out = collapseReceiptLines(
      [
        line({ id: 'f1', nm: 'Face Tissue', prod: 'facial tissue', tot: 224 }),
        line({
          id: 'f2',
          nm: 'Great Value 250 Family Facial Tissue',
          prod: 'facial tissue',
          tot: 226,
        }),
      ],
      'printed',
    );
    expect(out).toHaveLength(2);
    expect(out.map((g) => [g.nm, g.count])).toEqual([
      ['Face Tissue', 1],
      ['Great Value 250 Family Facial Tissue', 1],
    ]);
  });

  it('printed mode merges only literal duplicates (same name, same price)', () => {
    const out = collapseReceiptLines(
      [
        line({ id: 'a1', nm: 'Avocado', prod: 'avocado', tot: 436 }),
        line({ id: 'a2', nm: 'Avocado', prod: 'avocado', tot: 436 }),
        line({ id: 'a3', nm: 'Avocado', prod: 'avocado', tot: 300 }), // on sale
      ],
      'printed',
    );
    expect(out).toHaveLength(2);
    expect(out.map((g) => [g.count, g.unit, g.total])).toEqual([
      [2, 436, 872],
      [1, 300, 300],
    ]);
  });

  it('preserves the original order of distinct lines', () => {
    const out = collapseReceiptLines([
      line({ id: '1', nm: 'Avocado', prod: 'avocado', tot: 436 }),
      line({ id: '2', nm: 'Carrots', prod: 'carrots', tot: 262 }),
      line({ id: '3', nm: 'Bananas', prod: 'bananas', tot: 360 }),
    ]);
    expect(out.map((g) => g.nm)).toEqual(['Avocado', 'Carrots', 'Bananas']);
  });
});

describe('collapseMembers', () => {
  const m = (
    id: string,
    tot: number,
    over: Partial<{ nm: string; prod: string; ded: boolean }> = {},
  ) => ({ id, tot, ...over });

  it('merges identical (name, price) lines and collects their ids in order', () => {
    const out = collapseMembers([
      m('a', 228, { nm: 'Black Beans' }),
      m('b', 228, { nm: 'Black Beans' }),
      m('c', 228, { nm: 'Black Beans' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'a',
      nm: 'Black Beans',
      unit: 228,
      count: 3,
      ids: ['a', 'b', 'c'],
    });
  });

  it('keeps different prices as separate member rows', () => {
    const out = collapseMembers([
      m('a', 228, { nm: 'Beans' }),
      m('b', 250, { nm: 'Beans' }),
    ]);
    expect(out.map((e) => [e.unit, e.ids])).toEqual([
      [228, ['a']],
      [250, ['b']],
    ]);
  });

  it('does NOT carry a deductible flag in view mode (default)', () => {
    const out = collapseMembers([m('a', 228, { nm: 'X', ded: true })]);
    expect(out[0].ded).toBeUndefined();
  });

  it('byDeductible splits a mixed-deductible pair so no checkbox hides state', () => {
    const out = collapseMembers(
      [
        m('a', 228, { nm: 'X', ded: true }),
        m('b', 228, { nm: 'X', ded: false }),
      ],
      { byDeductible: true },
    );
    expect(out).toHaveLength(2);
    expect(out.map((e) => [e.ded, e.ids])).toEqual([
      [true, ['a']],
      [false, ['b']],
    ]);
  });

  it('byDeductible merges same-ded duplicates and carries the flag + ids', () => {
    const out = collapseMembers(
      [
        m('a', 228, { nm: 'X', ded: true }),
        m('b', 228, { nm: 'X', ded: true }),
      ],
      { byDeductible: true },
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ ded: true, count: 2, ids: ['a', 'b'] });
  });

  it('falls back to prod then "Item" for the display name', () => {
    expect(collapseMembers([m('a', 100, { prod: 'milk' })])[0].nm).toBe('milk');
    expect(collapseMembers([m('a', 100)])[0].nm).toBe('Item');
  });
});

describe('sentenceCase', () => {
  it('uppercases the first letter of a lowercase canonical, leaving the rest', () => {
    expect(sentenceCase('facial tissue')).toBe('Facial tissue');
    expect(sentenceCase('milk')).toBe('Milk');
  });

  it('handles empty input and a non-letter first character', () => {
    expect(sentenceCase('')).toBe('');
    expect(sentenceCase('2% milk')).toBe('2% milk');
  });
});

describe('groupDisplay displayLabel', () => {
  const cg = (over: Partial<CollapsedReceiptLine>): CollapsedReceiptLine => ({
    key: 'k',
    taxonomyVer: 1,
    unit: 100,
    count: 1,
    total: 100,
    ids: ['a'],
    lines: [],
    ...over,
  });

  it('sentence-cases the canonical for display, keeping the raw label for logic/aria', () => {
    const d = groupDisplay(
      cg({ prod: 'facial tissue', nm: 'Face Tissue' }),
      true,
    );
    expect(d.displayLabel).toBe('Facial tissue');
    expect(d.label).toBe('facial tissue'); // raw canonical: mapping identity + aria
  });

  it('shows a no-canonical line by its printed name, unchanged', () => {
    const d = groupDisplay(cg({ prod: undefined, nm: 'MYSTERY ITEM' }), true);
    expect(d.displayLabel).toBe('MYSTERY ITEM');
  });

  it('printed mode (read-only) shows the printed name, not the canonical', () => {
    const d = groupDisplay(
      cg({ prod: 'facial tissue', nm: 'Face Tissue' }),
      false,
    );
    expect(d.displayLabel).toBe('Face Tissue');
  });
});

describe('memberAmount', () => {
  const entry = (over: Partial<GroupMemberEntry> = {}): GroupMemberEntry => ({
    key: 'e',
    nm: 'Item',
    count: 1,
    unit: 448,
    ids: ['e'],
    ...over,
  });

  it('shows a "N × $x.xx" quantity for a merged duplicate member', () => {
    const out = memberAmount(entry({ count: 2, unit: 436 }), 'USD');
    expect(out).toContain('×');
    expect(out).toContain('2');
    expect(out).toContain('4.36');
  });

  it('shows a lone member its own amount, never blank (G1)', () => {
    // Regression: a single-member subline (count 1) used to return '' when its
    // group held only one line, so "KLX ML 4X" printed with no price.
    expect(memberAmount(entry({ count: 1, unit: 448 }), 'USD')).toContain(
      '4.48',
    );
    expect(memberAmount(entry({ count: 1, unit: 448 }), 'USD')).not.toBe('');
  });
});

// ---------------------------------------------------------------------------
// Attaching a scan to a line (barcode identity B.4; R17, B15, B1)
// ---------------------------------------------------------------------------

/**
 * The GTINs here are the repository's own worked example, not invented digits:
 * the can whose UPC-A is `040822346139` (the `toCanonicalGtin` docstring)
 * prints as `040822346130` on the Walmart paper (identity-layer plan), which
 * is the same 11 digits with the checksum replaced.
 */
const WALMART_PRINTED = '040822346130';
const CAN_GTIN = '00040822346139';

/**
 * A GENUINE 12-digit code that checks out on its own: `007874203148` is the
 * UPC-A `078742031484` with a leading zero and its check digit dropped, and it
 * happens to satisfy the check-digit rule read as a UPC-A in its own right.
 * Completing it would name the trade item below, which is exactly the
 * derivation the conditional refuses.
 */
const SELF_CONSISTENT_PRINTED = '007874203148';
const COMPLETED_GTIN = '00078742031484';

function groupsOf(lines: ProposedLine[]): CollapsedReceiptLine[] {
  return collapseReceiptLines(lines, 'product');
}

function codes(...entries: Array<[string, string | undefined]>) {
  return new Map<string, ScannedLine>(
    entries.map(([id, upc]) => [id, { id, upc }]),
  );
}

describe('printedCodeMatchesGtin', () => {
  it('joins a Walmart line through the derived check digit', () => {
    expect(printedCodeMatchesGtin(WALMART_PRINTED, CAN_GTIN)).toBe(true);
  });

  it('matches a genuine printed barcode as printed', () => {
    expect(printedCodeMatchesGtin('040822346139', CAN_GTIN)).toBe(true);
  });

  it('derives ONLY for a code that fails its own checksum', () => {
    // `007874203148` checks out as a GTIN, so it stands for itself and for
    // nothing else. Completing it would claim the line IS `00078742031484`,
    // a different trade item, off a code the receipt printed correctly.
    expect(
      printedCodeMatchesGtin(SELF_CONSISTENT_PRINTED, COMPLETED_GTIN),
    ).toBe(false);
    // Failing the checksum is the observable that says a digit was replaced or
    // dropped, and only then does a completion stand for the line: the same
    // trade item, printed either way.
    expect(printedCodeMatchesGtin(WALMART_PRINTED, CAN_GTIN)).toBe(true);
    expect(printedCodeMatchesGtin('04082234613', CAN_GTIN)).toBe(true);
    // A completion still names only the item its own digits name: a code that
    // fails its checksum does not become a wildcard.
    expect(printedCodeMatchesGtin('007874203147', CAN_GTIN)).toBe(false);
  });

  it('never matches a produce PLU, a blank code or a non-GTIN scan', () => {
    expect(printedCodeMatchesGtin('4011', CAN_GTIN)).toBe(false);
    expect(printedCodeMatchesGtin(undefined, CAN_GTIN)).toBe(false);
    // An unverifiable GTIN is refused rather than trusted from the caller (B1):
    // `00040822346130` fails its own check digit.
    expect(printedCodeMatchesGtin(WALMART_PRINTED, '00040822346130')).toBe(
      false,
    );
  });
});

describe('resolveScan', () => {
  it('resolves a whole collapsed duplicate group from ONE scan (R17, B15)', () => {
    const groups = groupsOf([
      line({ id: 'a1', nm: 'avocados', prod: 'avocados', tot: 436 }),
      line({ id: 'a2', nm: 'avocados', prod: 'avocados', tot: 436 }),
    ]);
    const out = resolveScan(
      groups,
      codes(['a1', undefined], ['a2', undefined]),
      CAN_GTIN,
      'a1',
    );
    expect(out).toEqual({ key: 'a1', ids: ['a1', 'a2'] });
  });

  it('does NOT fan over members that differ in name or in price', () => {
    // One canonical group, two trade items: the collapse's own opening example.
    const tissue = groupsOf([
      line({ id: 't1', nm: 'Face Tissue', prod: 'facial tissue', tot: 224 }),
      line({ id: 't2', nm: 'GV Tissue 250', prod: 'facial tissue', tot: 226 }),
    ]);
    expect(tissue).toHaveLength(1);
    expect(tissue[0].ids).toEqual(['t1', 't2']);
    expect(
      resolveScan(
        tissue,
        codes(['t1', undefined], ['t2', undefined]),
        CAN_GTIN,
        't1',
      ),
    ).toEqual({ key: 't1', ids: ['t1'] });

    // Same printed name, two prices: still two trade items on this receipt.
    const bananas = groupsOf([
      line({ id: 'b1', nm: 'Bananas', prod: 'bananas', tot: 100 }),
      line({ id: 'b2', nm: 'Bananas', prod: 'bananas', tot: 150 }),
    ]);
    expect(
      resolveScan(
        bananas,
        codes(['b1', undefined], ['b2', undefined]),
        CAN_GTIN,
        'b1',
      ),
    ).toEqual({ key: 'b1', ids: ['b1'] });
  });

  it('auto-matches a Walmart line by its printed code, with no row indicated', () => {
    const groups = groupsOf([
      line({ id: 'm1', nm: 'Whole Milk', prod: 'milk', tot: 399 }),
      line({ id: 'w1', nm: 'Pinto Beans', prod: 'beans', tot: 108 }),
    ]);
    expect(
      resolveScan(
        groups,
        codes(['m1', undefined], ['w1', WALMART_PRINTED]),
        CAN_GTIN,
      ),
    ).toEqual({ key: 'w1', ids: ['w1'] });
  });

  it('drops a member whose own printed code names a different trade item (B1)', () => {
    const groups = groupsOf([
      line({ id: 'x1', nm: 'Hummus', prod: 'hummus', tot: 349 }),
      line({ id: 'x2', nm: 'Hummus', prod: 'hummus', tot: 349 }),
    ]);
    // x2 printed the barcode of something else, so it is not this scan's line
    // however the two collapsed on screen.
    expect(
      resolveScan(
        groups,
        codes(['x1', undefined], ['x2', '078742031484']),
        CAN_GTIN,
        'x1',
      ),
    ).toEqual({ key: 'x1', ids: ['x1'] });
  });

  it('resolves nothing when the indicated line contradicts the scan', () => {
    const groups = groupsOf([
      line({ id: 'w1', nm: 'Pinto Beans', prod: 'beans', tot: 108 }),
    ]);
    expect(
      resolveScan(groups, codes(['w1', '078742031484']), CAN_GTIN, 'w1'),
    ).toBeNull();
  });

  it('resolves nothing for an unverified GTIN or an unknown row', () => {
    const groups = groupsOf([line({ id: 'a1', nm: 'avocados', tot: 436 })]);
    expect(
      resolveScan(groups, codes(['a1', undefined]), '00040822346130', 'a1'),
    ).toBeNull();
    expect(
      resolveScan(groups, codes(['a1', undefined]), CAN_GTIN, 'nope'),
    ).toBeNull();
    expect(resolveScan(groups, codes(['a1', undefined]), CAN_GTIN)).toBeNull();
  });
});
