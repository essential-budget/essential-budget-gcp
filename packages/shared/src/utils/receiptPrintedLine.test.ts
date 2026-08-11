/**
 * Unit tests: the shared printed-line vocabulary.
 *
 * Two readers depend on these shapes and would drift apart if each kept its
 * own: `receipt-line-quantity.ts` (does the line STATE this count? D7) and
 * `receiptLineAbbreviation.ts` (which part of the line is the PRODUCT?). The
 * lines quoted are verbatim from the receipts this repository holds - the
 * Walmart lines from `scripts/testing/receipt-golden/golden/
 * grocery-abbreviated-upc.printed.txt`, the multi-buy shapes from the committed
 * Publix and Sprouts images.
 */

import { describe, it, expect } from 'vitest';
import {
  isPrintedCountToken,
  isPrintedMarkToken,
  isPrintedMeasureNumberToken,
  isPrintedMoneyToken,
  isPrintedUnitToken,
  multiBuyOfferIndices,
  multiBuyOfferSpan,
  isPrintedPerUnitToken,
  printedAtPhraseSpan,
  printedNumbersMatch,
  readPrintedGluedMeasure,
  readPrintedQuantityTokens,
  toPrintedNumber,
  tokenizePrintedLine,
} from './receiptPrintedLine';

describe('tokenizePrintedLine', () => {
  it('treats every run of whitespace as one separator, newlines included', () => {
    // A parse that folds a continuation line into one rawText may join it with
    // a space or with a newline; neither reader may depend on which.
    expect(tokenizePrintedLine('BANANAS   000000004011 F')).toEqual([
      'BANANAS',
      '000000004011',
      'F',
    ]);
    expect(tokenizePrintedLine('BANANAS 4011\n  2.34 lb\t@ 0.58')).toEqual([
      'BANANAS',
      '4011',
      '2.34',
      'lb',
      '@',
      '0.58',
    ]);
    expect(tokenizePrintedLine('   \n\t ')).toEqual([]);
  });
});

describe('the token shapes a register prints', () => {
  it('reads a money column, in either decimal convention', () => {
    for (const money of ['2.97', '$19.99', '-5.00', '1,234.56', '12,50']) {
      expect(isPrintedMoneyToken(money)).toBe(true);
    }
    // A printed product code and a pack size are not prices: the two decimals
    // are the whole discriminator.
    for (const notMoney of ['040822346130', '16OZ', '3', '2,5', '1,000']) {
      expect(isPrintedMoneyToken(notMoney)).toBe(false);
    }
  });

  it('reads a tax / eligibility mark as one or two letters', () => {
    expect(isPrintedMarkToken('T')).toBe(true);
    expect(isPrintedMarkToken('FN')).toBe(true);
    expect(isPrintedMarkToken('BNS')).toBe(false);
    expect(isPrintedMarkToken('4.49')).toBe(false);
  });

  it('reads a count as a bare whole number of at most three digits', () => {
    expect(isPrintedCountToken('3')).toBe(true);
    expect(isPrintedCountToken('092')).toBe(true);
    // A printed item code is not a count, and neither is a price.
    expect(isPrintedCountToken('194346136460')).toBe(false);
    expect(isPrintedCountToken('3.00')).toBe(false);
  });

  it('reads a measure number and a unit', () => {
    expect(isPrintedMeasureNumberToken('2.34')).toBe(true);
    expect(isPrintedMeasureNumberToken('2,5')).toBe(true);
    expect(isPrintedMeasureNumberToken('2')).toBe(false);
    expect(isPrintedUnitToken('lb')).toBe(true);
    expect(isPrintedUnitToken('CT')).toBe(true);
    expect(isPrintedUnitToken('PK')).toBe(false);
  });

  it('reads a number glued to a REAL unit, and refuses a pack claim', () => {
    expect(readPrintedGluedMeasure('8OZ')).toBe(8);
    expect(readPrintedGluedMeasure('2.34LB')).toBe(2.34);
    // The D7 defect itself: `6M` is a marketing equivalence, `4X` a pack claim.
    expect(readPrintedGluedMeasure('6M')).toBeNull();
    expect(readPrintedGluedMeasure('12PK')).toBeNull();
    expect(readPrintedGluedMeasure('BANANAS')).toBeNull();
  });

  it('reads a printed number however it wrote its decimal separator', () => {
    expect(toPrintedNumber('2,5')).toBe(2.5);
    expect(toPrintedNumber('2.5')).toBe(2.5);
    expect(toPrintedNumber('nope')).toBeNull();
    expect(printedNumbersMatch(2.34, 2.34)).toBe(true);
    expect(printedNumbersMatch(2.34, 2.35)).toBe(false);
  });
});

describe('printedAtPhraseSpan - the columns the till worked out', () => {
  it('covers the measure the rate was worked out from, and the rate itself', () => {
    // `2.34 LB @ 0.58 /LB`: the phrase starts at the weight, not at the `@`,
    // and ends past the per-unit the rate is quoted against.
    expect(
      printedAtPhraseSpan(
        tokenizePrintedLine('BANANAS 4011 F 2.34 LB @ 0.58 /LB 1.36 O'),
      ),
    ).toEqual({ start: 3, end: 8 });
    expect(
      printedAtPhraseSpan(tokenizePrintedLine('BANANAS 4011 F 2.34LB @ 0.58')),
    ).toEqual({ start: 3, end: 6 });
  });

  it('covers a multi-buy offer through its offer price', () => {
    expect(
      printedAtPhraseSpan(
        tokenizePrintedLine('GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F'),
      ),
    ).toEqual({ start: 5, end: 10 });
  });

  it('covers a phrase that LEADS the line, which a deli register prints', () => {
    // The span is what lets a reader excise the phrase instead of truncating
    // the line at it: everything from index 3 on is the product.
    expect(
      printedAtPhraseSpan(tokenizePrintedLine('2 @ 3.97 CHEESEBURGER 7.94')),
    ).toEqual({ start: 0, end: 3 });
    expect(
      printedAtPhraseSpan(
        tokenizePrintedLine('2.34 LB @ 0.58 /LB BANANAS 1.36'),
      ),
    ).toEqual({ start: 0, end: 5 });
  });

  it('is null when the line prints no @ at all', () => {
    expect(
      printedAtPhraseSpan(tokenizePrintedLine('HONEST KIDS STRWBY 4.49 T F')),
    ).toBeNull();
  });

  it('falls back to the @ itself when no quantity precedes it', () => {
    expect(
      printedAtPhraseSpan(tokenizePrintedLine('SOMETHING @ 0.58')),
    ).toEqual({ start: 1, end: 3 });
    expect(printedAtPhraseSpan(tokenizePrintedLine('@ 0.58'))).toEqual({
      start: 0,
      end: 2,
    });
  });

  it('stops at the @ when what follows is not a printed rate', () => {
    // A register prints money with its cents, so a bare integer after `@` is
    // some other column. Stopping short keeps it rather than eating a word.
    expect(printedAtPhraseSpan(tokenizePrintedLine('TACOS @'))).toEqual({
      start: 1,
      end: 2,
    });
    expect(printedAtPhraseSpan(tokenizePrintedLine('TACOS @ EACH'))).toEqual({
      start: 1,
      end: 2,
    });
  });

  it('reads the per-unit only when the letters are a real unit', () => {
    expect(isPrintedPerUnitToken('/LB')).toBe(true);
    expect(isPrintedPerUnitToken('/lb')).toBe(true);
    // `GW ORG L/S KDNY BN` prints a slash inside the product name.
    expect(isPrintedPerUnitToken('L/S')).toBe(false);
    expect(isPrintedPerUnitToken('/XX')).toBe(false);
  });
});

describe('multiBuyOfferSpan - the promotion, only where a register prints it', () => {
  // `FOR` is an ordinary English word. Recognizing it anywhere on the line
  // reads a promotion out of a product's own description, and because the
  // identity key EXCISES this span, that false positive cuts the product out of
  // its own key. The shape is therefore anchored: `FOR` two tokens past the
  // `@`, with a bare count between them.

  it('reports the offer span, through the offer price', () => {
    expect(multiBuyOfferSpan(tokenizePrintedLine('1 @ 2 FOR 3.00'))).toEqual({
      start: 2,
      end: 5,
    });
    expect(
      multiBuyOfferSpan(
        tokenizePrintedLine('GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F'),
      ),
    ).toEqual({ start: 7, end: 10 });
  });

  it('refuses a FOR printed inside the description, at any distance', () => {
    // The regression: scanned rather than anchored, the `FOR` in `MEAL FOR 2
    // PEOPLE` was read as an offer, and the excision swallowed the description.
    expect(
      multiBuyOfferSpan(tokenizePrintedLine('1 @ 24.99 MEAL FOR 2 PEOPLE')),
    ).toBeNull();
    expect(
      multiBuyOfferSpan(tokenizePrintedLine('1 @ 5.99 SOUP FOR ONE PERSON')),
    ).toBeNull();
    expect(
      multiBuyOfferIndices(tokenizePrintedLine('1 @ 24.99 MEAL FOR 2 PEOPLE'))
        .size,
    ).toBe(0);
  });

  it('refuses everything that is not the verified shape', () => {
    // No `@` at all, and no leading count before it: the line does not say
    // which number is the offer and which is what was bought.
    expect(multiBuyOfferSpan(tokenizePrintedLine('3 FOR 5.00'))).toBeNull();
    expect(
      multiBuyOfferSpan(tokenizePrintedLine('SODA 2 FOR 3.00')),
    ).toBeNull();
    // The offer count is a bare integer; a decimal there is money.
    expect(
      multiBuyOfferSpan(tokenizePrintedLine('1 @ 2.50 FOR 5.00')),
    ).toBeNull();
    // A different joiner is a different shape.
    expect(
      multiBuyOfferSpan(tokenizePrintedLine('1 @ 2 EACH 3.00')),
    ).toBeNull();
    // Nothing after the `@`, and nothing after the offer count.
    expect(multiBuyOfferSpan(tokenizePrintedLine('1 @'))).toBeNull();
    expect(multiBuyOfferSpan(tokenizePrintedLine('1 @ 2'))).toBeNull();
  });

  it('still refuses the offer count when the price was cut off', () => {
    // A truncated `N FOR` states the promotion without its price. The offer
    // count is the dangerous token, so it is refused either way, and the span
    // still runs past the `FOR` so an excision leaves no stray word behind.
    expect(multiBuyOfferSpan(tokenizePrintedLine('1 @ 2 FOR'))).toEqual({
      start: 2,
      end: 4,
    });
    expect(multiBuyOfferIndices(tokenizePrintedLine('1 @ 2 FOR'))).toEqual(
      new Set([2]),
    );
  });

  it('does not end the @ phrase on a FOR inside the description', () => {
    // The phrase falls back to the rate reading, so the excision takes
    // `1 @ 24.99` and the whole description survives as the key material.
    expect(
      printedAtPhraseSpan(
        tokenizePrintedLine('1 @ 24.99 MEAL FOR 2 PEOPLE 24.99'),
      ),
    ).toEqual({ start: 0, end: 3 });
  });
});

describe('readPrintedQuantityTokens - the numbers, and where they are', () => {
  it('reads a count, a measure and a glued size with their positions', () => {
    expect(
      readPrintedQuantityTokens(tokenizePrintedLine('EMPANADAS  3  6.75')),
    ).toEqual([{ index: 1, value: 3 }]);
    expect(
      readPrintedQuantityTokens(
        tokenizePrintedLine('2.34 lb @ 0.58 /lb 1.36 O'),
      ),
    ).toEqual([{ index: 0, value: 2.34 }]);
    expect(
      readPrintedQuantityTokens(
        tokenizePrintedLine('SBR 8OZ PN 040822346130 F 2.97 N'),
      ),
    ).toEqual([{ index: 1, value: 8 }]);
  });

  it('never reads the offer terms of a multi-buy as a count', () => {
    // One item was bought; `10 FOR 10.00` is the promotion it was priced under.
    expect(
      readPrintedQuantityTokens(tokenizePrintedLine('1 @ 10 FOR 10.00')),
    ).toEqual([{ index: 0, value: 1 }]);
    expect(multiBuyOfferIndices(tokenizePrintedLine('1 @ 2 FOR 3.00'))).toEqual(
      new Set([2, 4]),
    );
    // Without the `COUNT @` prefix the line does not say which number is which,
    // so nothing is refused.
    expect(multiBuyOfferIndices(tokenizePrintedLine('3 FOR 5.00')).size).toBe(
      0,
    );
    expect(
      multiBuyOfferIndices(tokenizePrintedLine('1 @ 2 EACH 3.00')).size,
    ).toBe(0);
  });

  it('reads nothing from a line that prints no count and no measure', () => {
    expect(
      readPrintedQuantityTokens(
        tokenizePrintedLine('KG SLTD STX 767707002140 F 4.96 N'),
      ),
    ).toEqual([]);
  });
});
