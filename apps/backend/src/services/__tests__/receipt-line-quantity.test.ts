/**
 * Unit tests: what a receipt line PRINTS about how much was bought
 * (scan accuracy S6, D7).
 *
 * The lines quoted here are verbatim from the receipt that opened D-072/D-073
 * (`scripts/testing/receipt-golden/golden/grocery-abbreviated-upc.printed.txt`),
 * because the whole point of the reader is what it does with THAT paper: `6M`
 * is not six of anything, and `2.34 lb` is a real measure.
 */

import { describe, it, expect } from 'bun:test';
import {
  readPrintedQuantities,
  printedQuantitySupports,
} from '../receipt-line-quantity';

describe('readPrintedQuantities - the forms a register prints', () => {
  const ACCEPTED: Array<[string, number[], string]> = [
    ['2 @ 3.97', [2], 'a count against its unit price'],
    ['2.34 lb @ 0.58 /lb              1.36 O', [2.34], 'a weighed measure'],
    ['QTY 3 TACOS 6.75', [3], 'an explicit label'],
    ['3 TACOS 6.75', [3], 'a leading count on a restaurant line'],
    ['EMPANADAS  3  6.75', [3], 'a count printed in its own column'],
    [
      'SBR 8OZ PN     040822346130 F       2.97 N',
      [8],
      'a size glued to a real unit',
    ],
    ['TIDE 92 OZ 11.97', [92], 'a size spaced from a real unit'],
    ['CHIPS 12 CT 4.99', [12], 'a count unit'],
    ['PANE 2,5 KG 12,50', [2.5], 'a decimal comma'],
  ];

  for (const [rawText, expected, why] of ACCEPTED) {
    it(`reads ${JSON.stringify(expected)} from "${rawText}" (${why})`, () => {
      expect(readPrintedQuantities(rawText)).toEqual(expected);
    });
  }

  const REJECTED: Array<[string, string]> = [
    // The defect itself: a marketing equivalence on a 2-roll pack.
    ['GV PREM 6M     194346066780         8.97 X', '6M is not six of anything'],
    ['KLX FCL TISS 4X 194346066781 5.48 X', '4X is a pack claim'],
    ['COKE 12PK 5.99', 'pk is deliberately not a comparable unit'],
    [
      'DISPSTORBAGS   194346136460         2.96 X',
      'a printed item code is not a count',
    ],
    [
      '194346066780 GV PREM 6M 8.97 X',
      'a leading item code is not a leading count',
    ],
    [
      'KG SLTD STX    767707002140 F       4.96 N',
      'nothing on the line counts',
    ],
    [
      'GV 2% MLK GAL  078742021126 F       3.18 O',
      'a percentage is not a count',
    ],
    ['SODA 1.99 A', 'a price beside a rate-class letter is not a measure'],
    ['', 'an empty line'],
  ];

  for (const [rawText, why] of REJECTED) {
    it(`reads nothing from "${rawText}" (${why})`, () => {
      expect(readPrintedQuantities(rawText)).toEqual([]);
    });
  }

  it('a printed PRICE never corroborates a count of the same value', () => {
    // The count column and the money column are told apart by the decimal, and
    // nothing else: a register prints a count as `3` and $3.00 as `3.00`.
    // Without that, every $2.00 line would "support" a quantity of 2.
    expect(readPrintedQuantities('SODA 3.00')).toEqual([]);
    expect(printedQuantitySupports('SODA 3.00', 3)).toBe(false);
    expect(printedQuantitySupports('SODA 3 3.00', 3)).toBe(true);
  });

  it('reads the rate off a weighed line as a rate, not as a second quantity', () => {
    // `0.58 /lb` is money per unit. Accepting it would let a parse "support"
    // any quantity that happened to match a printed rate.
    expect(readPrintedQuantities('2.34 lb @ 0.58 /lb 1.36 O')).not.toContain(
      0.58,
    );
  });
});

describe('the multi-buy offer shape (1 @ 2 FOR 3.00)', () => {
  // Verified on real receipts at Sprouts (`1 @ 2 FOR 3.00`) and Publix
  // (`1 @ 10 FOR 10.00`), and present at three of the six chains sampled. One
  // item was bought; `2 FOR 3.00` is the promotion it was priced under. The
  // offer count is printed as a bare integer, exactly like a real count, so
  // the count/money split cannot tell them apart on its own - this is the one
  // shape where a wrong count is CORROBORATED by the printed line.

  it('reads the count from before the @, never the offer count', () => {
    expect(readPrintedQuantities('1 @ 2 FOR 3.00')).toEqual([1]);
    expect(readPrintedQuantities('1 @ 10 FOR 10.00')).toEqual([1]);
  });

  it('refuses to corroborate the offer count as a quantity', () => {
    // The regression this exists for: with the offer count readable, a parse
    // claiming 2 on a line where one item was bought is "supported by the
    // printed line" and survives the repair seam, filing a unit price exactly
    // half what was paid.
    expect(printedQuantitySupports('1 @ 2 FOR 3.00', 2)).toBe(false);
    expect(printedQuantitySupports('1 @ 10 FOR 10.00', 10)).toBe(false);
    expect(printedQuantitySupports('1 @ 2 FOR 3.00', 1)).toBe(true);
  });

  it('skips a whole-dollar offer price, which looks exactly like a count', () => {
    expect(readPrintedQuantities('1 @ 2 FOR 3')).toEqual([1]);
    expect(printedQuantitySupports('1 @ 2 FOR 3', 3)).toBe(false);
  });

  it('keeps the leading count when more than one was bought on the offer', () => {
    expect(readPrintedQuantities('2 @ 2 FOR 3.00')).toEqual([2]);
    expect(printedQuantitySupports('2 @ 2 FOR 3.00', 2)).toBe(true);
  });

  it('leaves a bare "N FOR price" alone, having no leading count to trust', () => {
    // Deliberately NOT refused. Without the `COUNT @` prefix the line does not
    // say whether N is the offer or what was bought, and refusing it would
    // delete counts receipts really print. Only the verified shape is refused.
    expect(readPrintedQuantities('3 FOR 5.00')).toEqual([3]);
    expect(readPrintedQuantities('SODA 2 FOR 3.00')).toEqual([2]);
  });

  it('leaves the weighed shape alone, whose @ carries no count before it', () => {
    expect(readPrintedQuantities('2.34 lb @ 0.58 /lb 1.36 O')).toEqual([2.34]);
    expect(readPrintedQuantities('2 @ 3.97')).toEqual([2]);
  });
});

describe('printedQuantitySupports', () => {
  it('matches numerically, not textually', () => {
    expect(printedQuantitySupports('2.34 lb @ 0.58 /lb 1.36 O', 2.34)).toBe(
      true,
    );
    expect(printedQuantitySupports('2 @ 3.97', 2)).toBe(true);
    expect(printedQuantitySupports('2 @ 3.97', 3)).toBe(false);
  });

  it('supports nothing when there is no printed line to read', () => {
    expect(printedQuantitySupports(null, 2)).toBe(false);
    expect(printedQuantitySupports(42, 2)).toBe(false);
    expect(printedQuantitySupports(undefined, 2)).toBe(false);
  });
});
