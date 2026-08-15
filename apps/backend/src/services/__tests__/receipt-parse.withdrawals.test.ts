/**
 * Unit tests: what the repair seam took back, and the one ranking signal that
 * cannot fire without it (barcode identity D.4, R16).
 *
 * WHY THESE RUN THE REAL SEAM. `rankScanHints` ranks a line partly on
 * `field-withdrawn` - our own code refused a value this line claimed - and the
 * repair itself erases the evidence for it: the fields are nulled in place, so
 * a category the seam REFUSED and a category the model never returned are the
 * same line afterwards. So every case below sends a raw parse through
 * `repairReceiptParseOutput` and ranks the record IT reports, rather than
 * handing the ranking a withdrawal by hand. A seam that recorded nothing turns
 * the positive cases red; a seam that recorded every nulled field turns the
 * negative ones red, and that pairing is the whole point: "withdrew everything"
 * passes a one-sided test and ranks nothing in production.
 */

import { describe, it, expect } from 'bun:test';
import {
  normalizeReceiptParseOutput,
  receiptParseResultSchema,
  repairReceiptParseOutput,
  type RepairedReceiptParse,
} from '../receipt-parse.schema';
import { STUB_PARSE_DEFAULT } from '../receipt-parse.stub';
import {
  rankScanHints,
  SCAN_HINT_WEIGHTS,
  type ScanHintLine,
} from '../receipt-product-identity';

/** One raw line, from the stub's first line with the case's fields over it. */
const line = (over: Record<string, unknown>): Record<string, unknown> => ({
  ...STUB_PARSE_DEFAULT.lineItems[0]!,
  ...over,
});

/**
 * A raw parse response carrying these lines. Receipt-level money comes from the
 * stub and is not what any of this reads: the seam judges a line against its
 * OWN printed text and its own money, and the totals are the reconciliation's
 * business, one layer up.
 */
const rawParse = (lines: Array<Record<string, unknown>>): unknown => ({
  ...STUB_PARSE_DEFAULT,
  lineItems: lines,
});

/** The repaired lines, as a `Record` again, for asserting on the fold. */
const repairedLines = (value: unknown): Array<Record<string, unknown>> =>
  (value as { lineItems: Array<Record<string, unknown>> }).lineItems;

/**
 * The parse's lines as a caller assembling the ranking holds them.
 *
 * THE ONE LINE UNDER TEST IS `withdrawn`: it is the seam's own record, looked
 * up exactly the way a production caller will (`withdrawn.get(lineNo) ?? []`).
 * The other three caller facts are pinned to their settled values - the
 * identity is remembered, a person confirmed it, no earlier receipt carried it,
 * and the money multiplies out - so that nothing but a withdrawal can put a
 * line on the list, and any hint below is the withdrawal record's doing.
 */
const hintLines = ({
  value,
  withdrawn,
}: RepairedReceiptParse): ScanHintLine[] =>
  repairedLines(value).map((item) => ({
    lineNo: item['lineNo'] as number,
    rawText: item['rawText'] as string | null,
    name: item['name'] as string | null,
    upc: item['upc'] as string | null,
    totalCents: item['totalPriceCents'] as number,
    isDiscount: item['isDiscount'] === true,
    withdrawn: withdrawn.get(item['lineNo'] as number) ?? [],
    arithmeticFailed: false,
    hasMemoryEntry: true,
    humanVerified: true,
    priorReceipts: 0,
  }));

/** D-073's pretzel line: the abbreviation nobody could read, filed as bread. */
const UNREADABLE = {
  rawText: 'KG SLTD STX 767707002140 4.96 X',
  upc: '767707002140',
  name: null,
  quantity: null,
  unit: null,
  unitPriceCents: null,
  totalPriceCents: 496,
};

/** D-073's paper towels: `6M` is a pack claim, not a count of six. */
const PAPER_TOWELS = {
  rawText: 'GV PREM 6M     194346066780         8.97 X',
  upc: '194346066780',
  name: 'Great Value Premium Paper Towels',
  canonicalProduct: 'paper towels',
  quantity: 6,
  unit: 'ct',
  unitPriceCents: null,
  totalPriceCents: 897,
};

describe('the ranking sees what the repair seam withdrew (D.4, R16)', () => {
  it('hints `field-withdrawn` on the line whose category was taken back', () => {
    // Two lines the parse could not identify, differing in ONE thing: the
    // first claimed a shopping category and the seam refused it, the second
    // never claimed one. Both fire `name-missing`, so anything that separates
    // them is the withdrawal.
    const ranked = rankScanHints(
      hintLines(
        repairReceiptParseOutput(
          rawParse([
            line({
              ...UNREADABLE,
              lineNo: 1,
              canonicalProduct: 'buns and rolls',
            }),
            line({ ...UNREADABLE, lineNo: 2, canonicalProduct: null }),
          ]),
        ),
      ),
    );
    const withdrawn = ranked.find((hint) => hint.lineNo === 1)!;
    const untouched = ranked.find((hint) => hint.lineNo === 2)!;
    expect(withdrawn.reasons).toEqual(['name-missing', 'field-withdrawn']);
    expect(untouched.reasons).toEqual(['name-missing']);
    expect(withdrawn.score - untouched.score).toBe(
      SCAN_HINT_WEIGHTS['field-withdrawn'],
    );
    // And the withdrawal is what put it at the head of the list.
    expect(ranked.map((hint) => hint.lineNo)).toEqual([1, 2]);
  });

  it('hints a withdrawn pack count, and leaves out the count it kept', () => {
    // The strongest form of the negative half: the second line is identified,
    // remembered, confirmed, cheap and its money multiplies out, so if the
    // seam reported a withdrawal it never made, the line appears here. Nothing
    // else can put it on the list.
    const ranked = rankScanHints(
      hintLines(
        repairReceiptParseOutput(
          rawParse([
            line({ ...PAPER_TOWELS, lineNo: 1 }),
            line({
              lineNo: 2,
              rawText: '2 @ 3.97 CHZBGR 7.94',
              upc: null,
              name: 'Cheeseburger',
              canonicalProduct: 'prepared food',
              quantity: 2,
              unit: 'ea',
              unitPriceCents: 397,
              totalPriceCents: 794,
            }),
          ]),
        ),
      ),
    );
    expect(ranked).toEqual([
      {
        lineNo: 1,
        score: SCAN_HINT_WEIGHTS['field-withdrawn'],
        reasons: ['field-withdrawn'],
      },
    ]);
  });
});

describe('the repair seam records what it withdrew (D.4)', () => {
  it('records the field it took back, and nothing from the lines it left', () => {
    const { withdrawn } = repairReceiptParseOutput(
      rawParse([
        // Claimed a category on a line it never identified: refused.
        line({ ...UNREADABLE, lineNo: 1, canonicalProduct: 'buns and rolls' }),
        // Also unidentified, but claimed no category. The seam still assigns
        // null over null, which is not a withdrawal and must not be recorded:
        // recorded, `field-withdrawn` would fire on every unnamed line of
        // every receipt and rank nothing.
        line({ ...UNREADABLE, lineNo: 2, canonicalProduct: null }),
        // An empty string is not a value that would have been stored either.
        line({ ...UNREADABLE, lineNo: 3, canonicalProduct: '  ' }),
        // Claimed a count nothing on the line supports: refused.
        line({ ...PAPER_TOWELS, lineNo: 4 }),
        // Identified, and its count multiplies out: nothing refused.
        line({ lineNo: 5 }),
      ]),
    );
    expect([...withdrawn]).toEqual([
      [1, ['category']],
      [4, ['quantity']],
    ]);
  });

  it('records both when one line lost its category AND its count', () => {
    const { value, withdrawn } = repairReceiptParseOutput(
      rawParse([
        line({
          ...PAPER_TOWELS,
          lineNo: 1,
          name: null,
          canonicalProduct: 'paper towels',
        }),
      ]),
    );
    expect(withdrawn.get(1)).toEqual(['category', 'quantity']);
    // The line itself carries no trace of either, which is why the record has
    // to exist: `canonicalProduct`, `quantity` and `unit` all read as "the
    // model never said".
    expect(repairedLines(value)[0]).toMatchObject({
      canonicalProduct: null,
      quantity: null,
      unit: null,
    });
  });

  it('unions the withdrawals of two lines the model gave one lineNo', () => {
    const { value, withdrawn } = repairReceiptParseOutput(
      rawParse([
        line({ ...UNREADABLE, lineNo: 1, canonicalProduct: 'buns and rolls' }),
        line({ ...PAPER_TOWELS, lineNo: 1 }),
      ]),
    );
    // The contract does not require `lineNo` to be unique, so this parse is
    // valid and both withdrawals are real. One replacing the other would lose
    // a fact the ranking is entitled to.
    expect(receiptParseResultSchema.safeParse(value).success).toBe(true);
    expect(withdrawn.get(1)).toEqual(['category', 'quantity']);
  });

  it('keys the record on the lineNo the fold left, not the one sent', () => {
    // A register wrapped the first description over two printed lines (R21,
    // E.3). The fold removes the tail and restates the printed order, so the
    // third line arrives at validation as line 2 - and a record keyed on the
    // number the model sent would point the ranking at a line that no longer
    // exists.
    const { value, withdrawn } = repairReceiptParseOutput(
      rawParse([
        line({
          lineNo: 1,
          rawText: 'MOTORCRAFT FL-500S',
          upc: null,
          name: 'Motorcraft Oil Filter',
          canonicalProduct: 'oil filters',
          quantity: 1,
          unit: 'ea',
          unitPriceCents: 899,
          totalPriceCents: 899,
        }),
        line({
          lineNo: 2,
          rawText: 'OIL FILTER',
          upc: null,
          name: null,
          canonicalProduct: null,
          quantity: null,
          unit: null,
          unitPriceCents: null,
          totalPriceCents: 0,
        }),
        line({ ...UNREADABLE, lineNo: 3, canonicalProduct: 'buns and rolls' }),
      ]),
    );
    expect(repairedLines(value).map((item) => item['lineNo'])).toEqual([1, 2]);
    expect([...withdrawn]).toEqual([[2, ['category']]]);
  });

  it('records nothing against a lineNo the contract could not accept', () => {
    // Inventing a key for a malformed line would put a hint on a line that is
    // about to be rejected with the whole parse. There is nothing to rank, so
    // there is nothing to record.
    const { value, withdrawn } = repairReceiptParseOutput(
      rawParse([
        line({ ...UNREADABLE, lineNo: 0, canonicalProduct: 'buns and rolls' }),
        line({
          ...UNREADABLE,
          lineNo: 1.5,
          canonicalProduct: 'buns and rolls',
        }),
        line({
          ...UNREADABLE,
          lineNo: 'two',
          canonicalProduct: 'buns and rolls',
        }),
      ]),
    );
    expect([...withdrawn]).toEqual([]);
    expect(receiptParseResultSchema.safeParse(value).success).toBe(false);
  });
});

describe('normalizeReceiptParseOutput is the same repair, record dropped', () => {
  it('returns exactly the response the recording repair returns', () => {
    // Every existing caller of the seam goes through this wrapper, so the
    // repair must not have moved. Two identical inputs, because the repair
    // rewrites the response in place.
    const lines = () => [
      line({ ...UNREADABLE, lineNo: 1, canonicalProduct: 'buns and rolls' }),
      line({ ...PAPER_TOWELS, lineNo: 2 }),
    ];
    const viaWrapper = normalizeReceiptParseOutput(rawParse(lines()));
    const recorded = repairReceiptParseOutput(rawParse(lines()));
    expect(viaWrapper).toEqual(recorded.value);
    expect([...recorded.withdrawn]).toEqual([
      [1, ['category']],
      [2, ['quantity']],
    ]);
  });

  it('hands back a response it cannot read, with an empty record', () => {
    const parse = repairReceiptParseOutput('raw');
    expect(parse.value).toBe('raw');
    expect(parse.withdrawn.size).toBe(0);
    expect(normalizeReceiptParseOutput(null)).toBeNull();
  });
});
