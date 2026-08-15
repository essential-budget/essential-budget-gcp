/**
 * Unit tests: intra-receipt brand consistency from the printed product code
 * (scan accuracy S4, decision D5 tier A).
 *
 * The cases are drawn from the receipt that opened D-072/D-073 and from the
 * shape of real grocery receipts, because the whole difficulty of this check is
 * that its two tiers of evidence look alike and are not alike. One printed code
 * read as two brands is impossible. A company prefix read as two brands is
 * ordinary - Procter & Gamble sells Tide, Cascade, Bounty and Charmin under
 * one - and stays ordinary when the register abbreviates one of them past
 * recognition, which is why the second tier is reported and never blocks.
 */

import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  assessBrandConsistency,
  brandsAgree,
  companyPrefixOf,
  COMPANY_PREFIX_LENGTH,
  identityWords,
  isBrandPrintedOnLine,
  toGtin13,
  toReceiptIdentityLines,
  indexPairedProducts,
  pairedProductsByLine,
  productPairingQuery,
  NO_PAIRED_PRODUCTS,
  rankScanHints,
  EXPENSIVE_LINE_CENTS,
  RECURRING_MIN_PRIOR_RECEIPTS,
  SCAN_HINT_WEIGHTS,
  type BrandConsistency,
  type PairableLine,
  type ReceiptIdentityLine,
  type ScanHintLine,
} from '../receipt-product-identity';
import type { ReceiptProductRecord } from '@my-eb-app/shared/schemas/budget-tracker';

/** The two Walmart private-label lines from the D-073 receipt. */
const STORAGE_BAGS: ReceiptIdentityLine = {
  lineNo: 1,
  rawText: 'DISPSTORBAGS 194346136460 2.96 X',
  upc: '194346136460',
  brand: 'Great Value',
};
const PAPER_TOWELS: ReceiptIdentityLine = {
  lineNo: 2,
  rawText: 'GV PREM 6M 194346066780 8.97 X',
  upc: '194346066780',
  brand: 'Great Value',
};

describe('toGtin13 (aligning printed codes of different lengths)', () => {
  it('right-aligns a UPC-A, keeps an EAN-13, and drops a GTIN-14 indicator', () => {
    expect(toGtin13('040822346130')).toBe('0040822346130');
    expect(toGtin13('4006381333931')).toBe('4006381333931');
    // The case pack of that same consumer unit: indicator 1, the consumer
    // unit's first 12 digits, then a check digit recomputed for the 14-digit
    // form. Dropping the indicator leaves the same company digits in the same
    // positions.
    expect(toGtin13('10040822346136')).toBe('0040822346136');
  });

  it('does NOT collapse a case pack onto its consumer unit', () => {
    // The GTIN-14's check digit is recomputed over the shifted positions, so
    // the last digit survives the alignment and the two 13-digit forms differ.
    // The blocking tier compares whole 13-digit values, so this is exactly why
    // a case pack beside its consumer unit can never be a CONTRADICTION.
    // Anything keyed on this value later inherits the same limit.
    expect(toGtin13('10040822346136')).not.toBe(toGtin13('040822346130'));
  });

  it('is null for anything that is not a printed GTIN', () => {
    // A produce PLU is an IFPS commodity code: every grower's yellow bananas
    // print 4011, so it identifies no brand owner.
    expect(toGtin13('4011')).toBeNull();
    expect(toGtin13('94011')).toBeNull();
    expect(toGtin13('not-a-code')).toBeNull();
    expect(toGtin13(null)).toBeNull();
    expect(toGtin13(undefined)).toBeNull();
    expect(toGtin13(40822346130)).toBeNull();
  });
});

describe('companyPrefixOf (which lines are siblings)', () => {
  it('groups two codes issued to the same company', () => {
    expect(companyPrefixOf(STORAGE_BAGS.upc)).toBe('0194346');
    expect(companyPrefixOf(PAPER_TOWELS.upc)).toBe('0194346');
    expect(companyPrefixOf(STORAGE_BAGS.upc)).toHaveLength(
      COMPANY_PREFIX_LENGTH,
    );
  });

  it('separates codes issued to different companies', () => {
    // Sabra, Procter & Gamble, Walmart's Great Value: three prefixes.
    expect(companyPrefixOf('040822346130')).toBe('0040822');
    expect(companyPrefixOf('037000338400')).toBe('0037000');
    expect(companyPrefixOf('078742370712')).toBe('0078742');
  });

  it('puts a case pack in the same COMPANY group as its consumer unit', () => {
    // The company positions survive the indicator digit, so the two are
    // siblings. They are NOT the same 13-digit value (see toGtin13 above), so
    // this is the only level at which the two pack levels ever meet.
    expect(companyPrefixOf('10040822346136')).toBe(
      companyPrefixOf('040822346130'),
    );
  });

  it('is null for a code that identifies no brand owner', () => {
    // Restricted circulation: a retailer's own in-store and variable-measure
    // numbers, reused across unrelated products.
    expect(companyPrefixOf('212345678901')).toBeNull();
    expect(companyPrefixOf('412345678901')).toBeNull();
    expect(companyPrefixOf('2001234567890')).toBeNull();
    // A PLU printed into a 12-digit field: the company positions are all zero.
    expect(companyPrefixOf('000000004011')).toBeNull();
    // And anything that is not a GTIN at all.
    expect(companyPrefixOf('4011')).toBeNull();
    expect(companyPrefixOf(null)).toBeNull();
  });
});

describe('identityWords', () => {
  it('keeps an apostrophised brand as one comparable word', () => {
    expect(identityWords("L'Oreal")).toEqual(['LOREAL']);
    expect(identityWords('Sweet Baby Ray’s')).toEqual([
      'SWEET',
      'BABY',
      'RAYS',
    ]);
  });

  it('folds an accent away instead of splitting the name on it', () => {
    // A model writes a brand the way the brand spells it, while the register
    // prints ASCII. Splitting on the accent made it a word BOUNDARY, so none
    // of these reconciled with their own ASCII spelling and one brand read
    // twice became a blocking contradiction.
    expect(identityWords('Nestlé')).toEqual(['NESTLE']);
    expect(identityWords("L'Oréal")).toEqual(['LOREAL']);
    expect(identityWords('Häagen-Dazs')).toEqual(['HAAGEN', 'DAZS']);
    expect(identityWords('Nestlé')).toEqual(identityWords('Nestle'));
  });

  it('keeps an undecomposable letter inside its word', () => {
    // `Ø` has no canonical decomposition, so folding cannot reach it. Splitting
    // on non-LETTERS rather than on non-ASCII still keeps the name in one
    // piece instead of shattering it into initials that mean nothing.
    expect(identityWords('Smørrebrød')).toEqual(['SMØRREBRØD']);
  });

  it('splits on everything else and drops empty words', () => {
    expect(identityWords('  Great-Value, 2% ')).toEqual([
      'GREAT',
      'VALUE',
      '2',
    ]);
    expect(identityWords('---')).toEqual([]);
  });
});

describe('isBrandPrintedOnLine (is this brand supported by the line?)', () => {
  it('accepts the abbreviations a register actually prints', () => {
    // Initials.
    expect(isBrandPrintedOnLine('Great Value', PAPER_TOWELS.rawText)).toBe(
      true,
    );
    // A printed token a brand word begins with - and the brand's OWN spelling
    // corroborates exactly as its ASCII form does, which is what the golden
    // fixture's `LOR PRF FRST` line depends on.
    expect(
      isBrandPrintedOnLine("L'Oreal", 'LOR PRF FRST 071249256756 9.97 X'),
    ).toBe(true);
    expect(
      isBrandPrintedOnLine("L'Oréal", 'LOR PRF FRST 071249256756 9.97 X'),
    ).toBe(true);
    expect(
      isBrandPrintedOnLine('Nestlé', 'NESTLE TOLL HSE 002800012345 3.98 N'),
    ).toBe(true);
    expect(
      isBrandPrintedOnLine(
        'Häagen-Dazs',
        'HAAGEN DAZS VAN 007457002104 4.98 N',
      ),
    ).toBe(true);
    expect(
      isBrandPrintedOnLine('Equate', 'EQ IBUPROFEN 681131328722 4.24 X'),
    ).toBe(true);
    // The brand printed in full, and a printed token that begins with it.
    expect(
      isBrandPrintedOnLine('Cascade', 'CASCADE GEL 037000338400 6.94 X'),
    ).toBe(true);
    expect(isBrandPrintedOnLine('Cascade', 'CASCADEGEL 6.94 X')).toBe(true);
  });

  it('rejects a brand the line says nothing about', () => {
    // The D5 case: this line prints its contents, never its maker.
    expect(isBrandPrintedOnLine('Ziploc', STORAGE_BAGS.rawText)).toBe(false);
    expect(isBrandPrintedOnLine('Great Value', STORAGE_BAGS.rawText)).toBe(
      false,
    );
    // Digits from the code and the money are not brand support either.
    expect(
      isBrandPrintedOnLine('Ferrero', 'SBR 8OZ PN 040822346130 F 2.97 N'),
    ).toBe(false);
    // A brand with no letters or digits at all supports nothing.
    expect(isBrandPrintedOnLine('---', 'GV PREM 6M')).toBe(false);
  });

  it('ignores single-character tokens, which are the flag and the tax code', () => {
    // `F` (food flag) and `N` (tax code) must not corroborate every brand
    // whose initial happens to match them.
    expect(
      isBrandPrintedOnLine('Nabisco', 'SBR 8OZ 040822346130 F 2.97 N'),
    ).toBe(false);
  });

  it('refuses a two-character token that is the unit and pack vocabulary', () => {
    // The same hazard as the single-character rule, one character up: `OZ`,
    // `EA` and `CA` are printed on lines that say nothing about a maker, and
    // false support is worse than none, because a corroborated read is what
    // pins a sibling.
    expect(
      isBrandPrintedOnLine('Ozarka', 'SPRNG WTR OZ 24PK 078742111111 3.98 N'),
    ).toBe(false);
    expect(
      isBrandPrintedOnLine('Eagle Brand', 'CNDNSD MLK EA 070970123456 3.24 N'),
    ).toBe(false);
    expect(
      isBrandPrintedOnLine('Cascade', 'DISH PODS CA 037000123456 6.94 X'),
    ).toBe(false);
    // `LB` must not corroborate a brand it is only the weight of.
    expect(isBrandPrintedOnLine('Libbys', 'GRAPES RED 2.34 LB 1.42 N')).toBe(
      false,
    );
  });

  it('keeps a two-character brand abbreviation at the head of the description', () => {
    // Where a register DOES abbreviate a brand to two characters is the front
    // of the line, which is exactly where `GV` and `EQ` are printed.
    expect(
      isBrandPrintedOnLine('Equate', 'EQ IBUPROFEN 681131328722 4.24 X'),
    ).toBe(true);
    expect(isBrandPrintedOnLine('Great Value', PAPER_TOWELS.rawText)).toBe(
      true,
    );
    // Some registers print the item code or a department number first, so the
    // head of the DESCRIPTION is the first printed word carrying a letter.
    expect(
      isBrandPrintedOnLine('Great Value', '194346066780 GV PREM 6M 8.97 X'),
    ).toBe(true);
    expect(isBrandPrintedOnLine('Equate', '0071 EQ IBUPROFEN 4.24 X')).toBe(
      true,
    );
    // Three characters and up are a name wherever they are printed.
    expect(
      isBrandPrintedOnLine('Cascade', 'DISH PODS CASCADE 037000123456 6.94 X'),
    ).toBe(true);
  });

  it('does not let a longer printed token swallow a two-letter brand word', () => {
    // `token.startsWith(word)` needs at least three letters of brand to be
    // evidence; otherwise "GVX WIDGET" would corroborate the brand "GV".
    expect(isBrandPrintedOnLine('GV', 'GVX WIDGET 194346136460')).toBe(false);
    expect(isBrandPrintedOnLine('GV', 'GV WIDGET 194346136460')).toBe(true);
  });
});

describe('brandsAgree', () => {
  it('accepts the same brand written differently', () => {
    expect(brandsAgree(['GREAT', 'VALUE'], ['GREAT', 'VALUE'])).toBe(true);
    expect(brandsAgree(['GREATVALUE'], ['GREAT', 'VALUE'])).toBe(true);
    expect(brandsAgree(['GREAT', 'VALUE'], ['GREAT', 'VALUE', 'PREMIUM'])).toBe(
      true,
    );
    expect(brandsAgree(['GREAT', 'VALUE', 'PREMIUM'], ['GREAT', 'VALUE'])).toBe(
      true,
    );
    // The register's own abbreviation of the brand, in both directions.
    expect(brandsAgree(['GREAT', 'VALUE'], ['GV'])).toBe(true);
    expect(brandsAgree(['SBR'], ['SWEET', 'BABY', 'RAYS'])).toBe(true);
  });

  it('accepts a brand written with and without its accents', () => {
    // The spelling a model uses against the spelling a register prints. Both
    // readings are the same brand, and on one printed code a disagreement here
    // would BLOCK a correct receipt.
    expect(brandsAgree(identityWords('Nestlé'), identityWords('Nestle'))).toBe(
      true,
    );
    expect(
      brandsAgree(identityWords("L'Oréal"), identityWords("L'Oreal")),
    ).toBe(true);
    expect(
      brandsAgree(identityWords('Häagen-Dazs'), identityWords('Haagen Dazs')),
    ).toBe(true);
    // ...and the register's initials of the accented spelling still resolve.
    expect(brandsAgree(identityWords('HD'), identityWords('Häagen-Dazs'))).toBe(
      true,
    );
  });

  it('accepts a trailing possessive S', () => {
    // `identityWords` removes the apostrophe, so the only difference left
    // between "Kellogg's" and "Kellogg" is the S, and one product cannot be
    // sent to review over it.
    expect(
      brandsAgree(identityWords("Kellogg's"), identityWords('Kellogg')),
    ).toBe(true);
    expect(
      brandsAgree(identityWords("Reese's Pieces"), identityWords('Reese')),
    ).toBe(true);
    // Short words keep their S, which is part of the name rather than a
    // suffix.
    expect(brandsAgree(['LES'], ['LE'])).toBe(false);
  });

  it('rejects two different brands, and an absent one', () => {
    expect(brandsAgree(['ZIPLOC'], ['GREAT', 'VALUE'])).toBe(false);
    expect(brandsAgree(['VALUE', 'GREAT'], ['GREAT', 'VALUE'])).toBe(false);
    expect(brandsAgree([], ['GREAT', 'VALUE'])).toBe(false);
    expect(brandsAgree(['GREAT', 'VALUE'], [])).toBe(false);
  });

  it('cannot reconcile a nickname with the name it abbreviates', () => {
    // The known residual, pinned so it stays visible rather than being
    // discovered on a user's receipt: "Coke" and "Coca-Cola" share no word to
    // compare, and separating that from two genuinely different brands needs a
    // brand-alias mapping - the external knowledge tier B holds and this
    // module refuses. `assessBrandConsistency` pins what it costs.
    expect(brandsAgree(identityWords('Coke'), identityWords('Coca-Cola'))).toBe(
      false,
    );
  });
});

describe('assessBrandConsistency', () => {
  const NOTHING: BrandConsistency = {
    contradictions: [],
    prefixDisagreements: [],
  };

  it('is silent when siblings agree', () => {
    expect(assessBrandConsistency([STORAGE_BAGS, PAPER_TOWELS])).toEqual(
      NOTHING,
    );
  });

  it('reports an unsupported brand its corroborated sibling disagrees with', () => {
    // The D5 worked example: the line prints nothing about its maker, so the
    // model reaches for the famous storage-bag brand - while its code says the
    // product came from the company whose sibling line prints `GV`.
    expect(
      assessBrandConsistency([
        { ...STORAGE_BAGS, brand: 'Ziploc' },
        PAPER_TOWELS,
      ]),
    ).toEqual({ contradictions: [], prefixDisagreements: [1, 2] });
  });

  it('leaves a multi-brand company alone when both lines print their brand', () => {
    // Procter & Gamble's prefix covers Tide and Cascade. Buying both is the
    // most ordinary receipt there is; flagging it would tax being correct.
    expect(
      assessBrandConsistency([
        {
          lineNo: 1,
          rawText: 'TIDE HE LIQ 037000127888 12.97 X',
          upc: '037000127888',
          brand: 'Tide',
        },
        {
          lineNo: 2,
          rawText: 'CASCADE GEL 037000338400 6.94 X',
          upc: '037000338400',
          brand: 'Cascade',
        },
      ]),
    ).toEqual(NOTHING);
  });

  it('never CONTRADICTS a multi-brand owner whose second brand the register abbreviated away', () => {
    // The accepted false-positive cost of the company-prefix tier, pinned so
    // it stays visible. Real registers drop vowels, so the common shape of a
    // multi-brand owner is one line that prints its brand and one that does
    // not - and BOTH readings are correct. There is no test available without
    // a brand-to-owner mapping (tier B) that separates these from the "Ziploc"
    // case above, so they are reported and never blocking.
    const pairs: Array<[ReceiptIdentityLine, ReceiptIdentityLine]> = [
      [
        {
          lineNo: 1,
          rawText: 'BOUNTY PPR TWL 037000112233 24.97 X',
          upc: '037000112233',
          brand: 'Bounty',
        },
        {
          lineNo: 2,
          rawText: 'CHRMN ULTRA 12R 037000445566 13.44 X',
          upc: '037000445566',
          brand: 'Charmin',
        },
      ],
      [
        {
          lineNo: 1,
          rawText: 'TIDE HE LIQ 037000127888 12.97 X',
          upc: '037000127888',
          brand: 'Tide',
        },
        {
          lineNo: 2,
          rawText: 'DWN ULTRA DISH 037000998877 3.97 X',
          upc: '037000998877',
          brand: 'Dawn',
        },
      ],
      [
        {
          lineNo: 1,
          rawText: 'MAINSTAYS HANGER 194346111117 4.88 X',
          upc: '194346111117',
          brand: 'Mainstays',
        },
        // Correct: Walmart's `0194346` carries Mainstays AND Great Value.
        { ...STORAGE_BAGS, lineNo: 2 },
      ],
    ];
    for (const pair of pairs) {
      expect(assessBrandConsistency(pair)).toEqual({
        contradictions: [],
        prefixDisagreements: [1, 2],
      });
    }
  });

  it('reports, never contradicts, two companies the short company key over-groups', () => {
    // `0850002` is one GS1 US allocation block: the 10-digit prefixes under it
    // go to as many as a thousand unrelated companies, so the 7-digit key
    // groups strangers. This is the cost of COMPANY_PREFIX_LENGTH, kept
    // visible - and kept out of the blocking tier.
    expect(
      assessBrandConsistency([
        {
          lineNo: 1,
          rawText: 'SIETE CHIPS 0850002001234 4.98 N',
          upc: '0850002001234',
          brand: 'Siete',
        },
        {
          lineNo: 2,
          rawText: 'ORG SALSA MLD 0850002999999 3.98 N',
          upc: '0850002999999',
          brand: 'Yellowbird',
        },
      ]),
    ).toEqual({ contradictions: [], prefixDisagreements: [1, 2] });
  });

  it('leaves two unsupported readings alone: neither pins the other', () => {
    expect(
      assessBrandConsistency([
        { ...STORAGE_BAGS, brand: 'Ziploc' },
        {
          ...PAPER_TOWELS,
          rawText: 'PREM 6M 194346066780 8.97 X',
          brand: 'Bounty',
        },
      ]),
    ).toEqual(NOTHING);
  });

  it('CONTRADICTS the same product read as two different brands, printed or not', () => {
    // One code is one product. No amount of "neither line says" makes two
    // brands possible, and no brand-to-owner mapping could make it possible
    // either - which is why this tier, alone, is strong enough to block.
    expect(
      assessBrandConsistency([
        {
          lineNo: 3,
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          brand: 'Sabra',
        },
        {
          lineNo: 4,
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          brand: 'Sweet Baby Rays',
        },
      ]),
    ).toEqual({ contradictions: [3, 4], prefixDisagreements: [] });
  });

  it('does NOT contradict one brand spelled two ways on one printed code', () => {
    // A duplicate line of the same product comes back with whichever spelling
    // the model reached for, and both are the same brand. This tier BLOCKS, so
    // a false contradiction here routes a correct receipt to review and
    // withholds it from the community price dataset until its owner opens it.
    const spellings: Array<[string, string, string]> = [
      ['Nestlé', 'Nestle', 'NESTLE TOLL HSE 002800012345 3.98 N'],
      ["L'Oréal", "L'Oreal", 'LOR PRF FRST 002800012345 9.97 X'],
      ['Häagen-Dazs', 'Haagen Dazs', 'HAAGEN DAZS VAN 002800012345 4.98 N'],
      ["Kellogg's", 'Kellogg', 'KELLOGGS FRSTD FLK 002800012345 4.98 N'],
    ];
    for (const [written, printed, rawText] of spellings) {
      expect(
        assessBrandConsistency([
          { lineNo: 1, rawText, upc: '002800012345', brand: written },
          { lineNo: 2, rawText, upc: '002800012345', brand: printed },
        ]),
      ).toEqual(NOTHING);
    }
  });

  it('lets an accented brand corroborate its own line, as its ASCII form does', () => {
    // The other half of folding the accent: the spelling a model writes must
    // still be SUPPORTED by the ASCII the register printed, or it would stop
    // pinning an unsupported sibling and the advisory tier would quietly go
    // silent on the D-073 shape.
    expect(
      assessBrandConsistency([
        {
          lineNo: 1,
          rawText: 'LOR PRF FRST 071249256756 9.97 X',
          upc: '071249256756',
          brand: "L'Oréal",
        },
        {
          lineNo: 2,
          rawText: 'HAIR SERUM 3OZ 071249111111 8.97 X',
          upc: '071249111111',
          brand: 'Garnier',
        },
      ]),
    ).toEqual({ contradictions: [], prefixDisagreements: [1, 2] });
  });

  it('CONTRADICTS a nickname beside the name it abbreviates: the known false positive', () => {
    // Pinned, not endorsed. "Coke" and "Coca-Cola" are one brand, but they
    // share no word to compare, and only a brand-alias mapping (tier B, out of
    // scope) could tell that from two genuinely different brands. So this
    // receipt goes to review while being correct - the residual cost of the
    // blocking tier, kept visible here so a change that removes it is a
    // deliberate one.
    expect(
      assessBrandConsistency([
        {
          lineNo: 1,
          rawText: 'COKE ZERO 12PK 004900012345 7.98 N',
          upc: '004900012345',
          brand: 'Coca-Cola',
        },
        {
          lineNo: 2,
          rawText: 'COKE ZERO 12PK 004900012345 7.98 N',
          upc: '004900012345',
          brand: 'Coke',
        },
      ]),
    ).toEqual({ contradictions: [1, 2], prefixDisagreements: [] });
  });

  it('reports, never contradicts, a case pack beside its consumer unit', () => {
    // The same product at two pack levels, read as two brands. The company
    // digits match so they are siblings, but the GTIN-14's recomputed check
    // digit means the 13-digit forms differ, so the blocking tier - which
    // compares whole 13-digit values - cannot see them as one product. This is
    // the advisory tier's shape, and the ONLY tier pack levels can reach.
    expect(
      assessBrandConsistency([
        {
          lineNo: 1,
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          brand: 'Sweet Baby Rays',
        },
        {
          lineNo: 2,
          rawText: 'HUMMUS CS 10040822346136 22.98 N',
          upc: '10040822346136',
          brand: 'Sabra',
        },
      ]),
    ).toEqual({ contradictions: [], prefixDisagreements: [1, 2] });
  });

  it('reports every disagreeing line once, in printed order', () => {
    expect(
      assessBrandConsistency([
        PAPER_TOWELS,
        { ...STORAGE_BAGS, lineNo: 5, brand: 'Ziploc' },
        { ...STORAGE_BAGS, lineNo: 9, upc: '194346999995', brand: 'Hefty' },
      ]),
    ).toEqual({ contradictions: [], prefixDisagreements: [2, 5, 9] });
  });

  it('separates the two tiers on a receipt carrying both', () => {
    expect(
      assessBrandConsistency([
        PAPER_TOWELS,
        { ...STORAGE_BAGS, lineNo: 5, brand: 'Ziploc' },
        {
          lineNo: 7,
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          brand: 'Sabra',
        },
        {
          lineNo: 8,
          rawText: 'SBR 8OZ PN 040822346130 F 2.97 N',
          upc: '040822346130',
          brand: 'Sweet Baby Rays',
        },
      ]),
    ).toEqual({ contradictions: [7, 8], prefixDisagreements: [2, 5] });
  });

  it('checks nothing on a line that carries no brand owner or no brand', () => {
    expect(
      assessBrandConsistency([
        // No code at all.
        { lineNo: 1, rawText: 'HP PRINTER PAPER 8.99', upc: null, brand: 'HP' },
        // A PLU: no company prefix.
        { lineNo: 2, rawText: 'BANANAS 4011', upc: '4011', brand: 'Chiquita' },
        // A store-assigned code: no company prefix either.
        {
          lineNo: 3,
          rawText: 'DELI TURKEY 212345678901 6.12',
          upc: '212345678901',
          brand: 'Boars Head',
        },
        // A code the contract rejects.
        {
          lineNo: 4,
          rawText: 'MYSTERY 99',
          upc: 'not-a-code',
          brand: 'Mystery',
        },
        // Sibling codes, but nothing to compare: one has no brand, the other's
        // brand has no comparable words.
        { ...STORAGE_BAGS, lineNo: 5, brand: null },
        { ...PAPER_TOWELS, lineNo: 6, brand: '---' },
        { ...PAPER_TOWELS, lineNo: 7, brand: 'Ziploc' },
      ]),
    ).toEqual(NOTHING);
  });
});

describe('toReceiptIdentityLines (untrusted parse output)', () => {
  it('reads the lines a live parse produced', () => {
    expect(
      toReceiptIdentityLines([
        {
          lineNo: 1,
          rawText: 'GV PREM 6M 194346066780 8.97 X',
          upc: '194346066780',
          brand: 'Great Value',
          totalPriceCents: 897,
        },
      ]),
    ).toEqual([
      {
        lineNo: 1,
        rawText: 'GV PREM 6M 194346066780 8.97 X',
        upc: '194346066780',
        brand: 'Great Value',
      },
    ]);
  });

  it('reduces anything malformed to nothing to check, never a cast', () => {
    expect(toReceiptIdentityLines(undefined)).toEqual([]);
    expect(toReceiptIdentityLines({ lineItems: [] })).toEqual([]);
    expect(
      toReceiptIdentityLines([
        null,
        'line',
        ['nested'],
        { rawText: 'no line no' },
      ]),
    ).toEqual([]);
    expect(toReceiptIdentityLines([{ lineNo: Number.NaN }])).toEqual([]);
    // A line number with nothing usable beside it still yields a line, so the
    // caller counts the same lines the parse produced.
    expect(
      toReceiptIdentityLines([{ lineNo: 2, upc: 7, brand: false }]),
    ).toEqual([{ lineNo: 2, rawText: '', upc: null, brand: null }]);
  });
});

/**
 * Unit tests: resolving a printed line to a trade item an earlier scan already
 * paired it with (barcode identity R4, decision B3).
 *
 * The pairing is the whole payoff of a scan at the five chains in six that
 * print no barcode, and it only pays if the key derived on the way IN is the
 * key derived on the way OUT. Both directions call the same normalizer here,
 * so what these pin is the three ways the answer can be wrong without anything
 * throwing: a key derived for a line the receipt never printed, a pairing from
 * ANOTHER store answering this store's label, and a label that resolves to a
 * line number nothing was asked about.
 */

/** Sabra hummus, as a person's own record would come back. */
const HUMMUS: ReceiptProductRecord = {
  id: 'rec-hummus',
  own: 'user',
  gtin: '00049000028911',
  gtinSrc: 'decoder_verified',
  nm: 'Sabra Roasted Pine Nut Hummus',
  nmSrc: 'camera_read',
};

/** A second trade item, so a wrong answer is a DIFFERENT record, not silence. */
const BEANS: ReceiptProductRecord = {
  id: 'rec-beans',
  own: 'budget',
  gtin: '10049000028918',
  gtinSrc: 'decoder_verified',
  nm: 'Great Value Organic Low Sodium Black Beans',
  nmSrc: 'typed',
};

const HUMMUS_LINE: PairableLine = {
  lineNo: 1,
  rawText: 'SBR 8OZ PN 2.97 F',
};
const BEANS_LINE: PairableLine = {
  lineNo: 2,
  rawText: 'GW ORG L/S BLK BNS 1.99 F',
};

describe('productPairingQuery', () => {
  it('asks about each printed label once, scoped to the merchant', () => {
    expect(
      productPairingQuery(
        [HUMMUS_LINE, BEANS_LINE, { lineNo: 3, rawText: 'SBR 8OZ PN 2.97 F' }],
        'PUBLIX',
      ),
    ).toEqual({
      merchant: 'PUBLIX',
      labels: ['SBR 8OZ PN', 'GW ORG L/S BLK BNS'],
    });
  });

  it('asks nothing when the receipt named no merchant (I5)', () => {
    // Without a merchant every store would share one namespace of
    // abbreviations, so the labels are not asked about at all rather than
    // asked about globally.
    expect(productPairingQuery([HUMMUS_LINE, BEANS_LINE], null)).toEqual({
      merchant: null,
      labels: [],
    });
    expect(productPairingQuery([HUMMUS_LINE], '   ')).toEqual({
      merchant: null,
      labels: [],
    });
  });

  it('spells the merchant ONE way, whatever the row stored (migration 137)', () => {
    // `receipts.merchant_normalized` carries no CHECK, and a backup restore
    // writes `merN` from the file verbatim, so the column can hold a spelling
    // the pairing table's own CHECK refuses. The key is normalized here - the
    // one place the write and the read both derive it - so a restored receipt
    // records a pairing instead of failing the scan, and resolves against
    // pairings recorded from parsed receipts.
    expect(
      productPairingQuery([HUMMUS_LINE], 'publix  super  markets '),
    ).toEqual({
      merchant: 'PUBLIX SUPER MARKETS',
      labels: ['SBR 8OZ PN'],
    });
    expect(productPairingQuery([HUMMUS_LINE], '\tPublix\n').merchant).toBe(
      'PUBLIX',
    );
  });

  it('asks nothing when no line yields a usable label', () => {
    // A price-only line and a blank one carry no identity, so a receipt of
    // them costs no query at all.
    expect(
      productPairingQuery(
        [
          { lineNo: 1, rawText: '2.97' },
          { lineNo: 2, rawText: null },
        ],
        'PUBLIX',
      ),
    ).toEqual({ merchant: null, labels: [] });
  });
});

describe('indexPairedProducts', () => {
  const query = productPairingQuery([HUMMUS_LINE, BEANS_LINE], 'PUBLIX');

  it('indexes a pairing recorded at THIS merchant under its label', () => {
    const paired = indexPairedProducts(
      [
        { merchant: 'PUBLIX', abbreviation: 'SBR 8OZ PN', record: HUMMUS },
        {
          merchant: 'PUBLIX',
          abbreviation: 'GW ORG L/S BLK BNS',
          record: BEANS,
        },
      ],
      query,
    );
    expect(paired.get('SBR 8OZ PN')).toEqual(HUMMUS);
    expect(paired.get('GW ORG L/S BLK BNS')).toEqual(BEANS);
  });

  it("never answers this store's label with another store's pairing (I7)", () => {
    // The read is merchant-scoped in SQL, so this row does not arrive in
    // ordinary operation - and the key is (merchant, label), so the rule lives
    // where widening that query cannot silently break it.
    const paired = indexPairedProducts(
      [{ merchant: 'TARGET', abbreviation: 'SBR 8OZ PN', record: BEANS }],
      query,
    );
    expect(paired.size).toBe(0);
  });

  it('ignores a label this receipt never printed', () => {
    const paired = indexPairedProducts(
      [{ merchant: 'PUBLIX', abbreviation: 'PAPER TOWELS', record: BEANS }],
      query,
    );
    expect(paired.size).toBe(0);
  });
});

describe('pairedProductsByLine', () => {
  it('resolves each line to its trade item, with no second scan (R4)', () => {
    const lines = [HUMMUS_LINE, BEANS_LINE];
    const query = productPairingQuery(lines, 'PUBLIX');
    const byLine = pairedProductsByLine(
      indexPairedProducts(
        [{ merchant: 'PUBLIX', abbreviation: 'SBR 8OZ PN', record: HUMMUS }],
        query,
      ),
      lines,
    );
    // Line 1 was paired by an earlier scan; line 2 never was, and its absence
    // is what tells a caller it is still worth scanning.
    expect(byLine.get(1)).toEqual(HUMMUS);
    expect(byLine.has(2)).toBe(false);
  });

  it('resolves nothing when nothing is paired', () => {
    expect(pairedProductsByLine(NO_PAIRED_PRODUCTS, [HUMMUS_LINE]).size).toBe(
      0,
    );
  });

  it('skips a line whose printed text yields no label', () => {
    const lines: PairableLine[] = [HUMMUS_LINE, { lineNo: 9, rawText: '2.97' }];
    const query = productPairingQuery(lines, 'PUBLIX');
    const byLine = pairedProductsByLine(
      indexPairedProducts(
        [{ merchant: 'PUBLIX', abbreviation: 'SBR 8OZ PN', record: HUMMUS }],
        query,
      ),
      lines,
    );
    expect([...byLine.keys()]).toEqual([1]);
  });
});

/**
 * Unit tests: the scan hint ranking (slice D.1, requirement R16).
 *
 * The ranking says which lines are worth asking a person to scan, and the one
 * thing it must never consult is the model's own opinion of its work. The
 * D-073 receipt cleared `PARSE_CONFIDENCE_THRESHOLD` while being wrong on
 * three lines, so a self-report ranks the confidently wrong lines LAST - the
 * exact set a scan exists to fix. Two of the tests below pin that: one shows a
 * sure parse still hinting, the other shows the module cannot even name the
 * field.
 */

/**
 * One settled line: identified, confirmed by a person, cheap, first purchase,
 * money that multiplies out, nothing withdrawn. NOTHING fires on it, so every
 * case below is this line with ONE fact changed, and any hint it produces is
 * that fact's doing.
 */
const settledLine = (
  over: Partial<ScanHintLine> & { lineNo: number },
): ScanHintLine => ({
  rawText: 'SBR 8OZ PN 2.97 F',
  name: "Sweet Baby Ray's Barbecue Sauce",
  upc: '00049000028911',
  totalCents: 297,
  isDiscount: false,
  withdrawn: [],
  arithmeticFailed: false,
  hasMemoryEntry: true,
  humanVerified: true,
  priorReceipts: 0,
  ...over,
});

/**
 * The same line as a caller building from a real parse would hold it: the
 * model's self-report attached, under the wire name (`conf`), the column name
 * (`parse_confidence`) and the parse's own (`confidence`).
 *
 * `ScanHintLine` has no member for any of them, which is the point - the cast
 * is how a test reaches past the type to check the RUNTIME behaviour, because
 * a type alone cannot stop an implementation reading a property that is there.
 */
const withModelConfidence = (
  line: ScanHintLine,
  confidence: number,
): ScanHintLine =>
  ({
    ...line,
    conf: confidence,
    confidence,
    parse_confidence: confidence,
  }) as ScanHintLine;

describe('rankScanHints: the model is never asked how sure it was (R16)', () => {
  it('hints a null name on a parse the model reported as near-certain', () => {
    // 0.99 clears PARSE_CONFIDENCE_THRESHOLD (0.8) twice over, and says
    // nothing about this line: the number is one per RECEIPT, and the receipt
    // that produced D-073 scored above the threshold while naming three lines
    // wrong. A field that is empty is a fact; a model's fluency is not.
    const hints = rankScanHints([
      withModelConfidence(settledLine({ lineNo: 1 }), 0.99),
      withModelConfidence(
        settledLine({ lineNo: 2, name: null, humanVerified: false }),
        0.99,
      ),
    ]);
    expect(hints.map((hint) => hint.lineNo)).toEqual([2]);
    expect(hints[0]?.reasons).toContain('name-missing');
  });

  it('never reads the self-reported confidence, by name or by effect', () => {
    // Two halves, because either alone passes a broken implementation. The
    // first proves the EXECUTABLE code (comments stripped by the transpiler,
    // since this module's prose cites the rule) does not so much as name the
    // field under any of its three spellings. The second proves the ranking
    // is unmoved when the value is sitting there to be read.
    const transpiler = new Bun.Transpiler({ loader: 'ts' });
    const code = transpiler.transformSync(
      readFileSync(
        join(import.meta.dir, '..', 'receipt-product-identity.ts'),
        'utf8',
      ),
    );
    expect(code.match(/parse_confidence|confidence|\bconf\b/i) ?? []).toEqual(
      [],
    );

    const lines = [
      settledLine({ lineNo: 1, name: null, humanVerified: false }),
      settledLine({
        lineNo: 2,
        totalCents: EXPENSIVE_LINE_CENTS,
        humanVerified: false,
      }),
    ];
    const ranked = rankScanHints(lines);
    expect(ranked.map((hint) => hint.lineNo)).toEqual([1, 2]);
    expect(
      rankScanHints(lines.map((l) => withModelConfidence(l, 0.99))),
    ).toEqual(ranked);
    expect(
      rankScanHints(lines.map((l) => withModelConfidence(l, 0.05))),
    ).toEqual(ranked);
  });
});

describe('rankScanHints: what the ranking is built from (strategy 6.5)', () => {
  it('puts identification failures above payoff, and ties in receipt order', () => {
    const hints = rankScanHints([
      settledLine({ lineNo: 1, humanVerified: false, priorReceipts: 4 }),
      settledLine({ lineNo: 2, name: null, humanVerified: false }),
      settledLine({ lineNo: 3, humanVerified: false, priorReceipts: 4 }),
      settledLine({
        lineNo: 4,
        humanVerified: false,
        totalCents: EXPENSIVE_LINE_CENTS,
      }),
    ]);
    // A line with no name at all outranks a staple, which outranks an
    // expensive one-off; lines 1 and 3 are the same case, so the receipt's own
    // order decides between them.
    expect(hints.map((hint) => hint.lineNo)).toEqual([2, 1, 3, 4]);
    expect(hints[0]?.score).toBe(
      SCAN_HINT_WEIGHTS['name-missing'] + SCAN_HINT_WEIGHTS['never-verified'],
    );
    expect(hints[0]?.reasons).toEqual(['name-missing', 'never-verified']);
  });

  it('leaves out a settled line, and never ranks a discount (6.6)', () => {
    const hints = rankScanHints([
      settledLine({ lineNo: 1 }),
      // A coupon has no package to scan, no identity to remember and no name
      // to correct. Ranked as a product it would fire three signals at once
      // and head the list of things to go and photograph.
      settledLine({
        lineNo: 2,
        isDiscount: true,
        rawText: 'COUPON -1.00',
        name: null,
        upc: null,
        hasMemoryEntry: false,
        humanVerified: false,
        totalCents: 100,
      }),
    ]);
    expect(hints).toEqual([]);
  });

  it('flags a name that is the printed line handed back, code and all', () => {
    const hints = rankScanHints([
      // D-073's paper-towel line. The register prints its own code inside the
      // description and the repair seam has already taken that code out of
      // the name, so the two sides only meet once the digits are dropped.
      settledLine({
        lineNo: 1,
        rawText: 'GV PREM 6M 194346066780 8.97 X',
        name: 'GV PREM 6M',
      }),
      // A real resolution of the same line is not an echo.
      settledLine({
        lineNo: 2,
        rawText: 'GV PREM 6M 194346066780 8.97 X',
        name: 'Great Value Premium Paper Towels',
      }),
      // Case, accents and punctuation are folded before the comparison, so a
      // model spelling the brand properly still reads as the echo it is.
      settledLine({
        lineNo: 3,
        rawText: 'HAAGEN DAZS VAN 5.49 F',
        name: 'Häagen-Dazs Van',
      }),
      // Nothing printed, so nothing to echo.
      settledLine({ lineNo: 4, rawText: null, name: 'Sabra Hummus' }),
      // A name that folds to no words at all compares against nothing.
      settledLine({ lineNo: 5, name: '---' }),
    ]);
    expect(hints.map((hint) => hint.lineNo)).toEqual([1, 3]);
    expect(hints[0]?.reasons).toEqual(['name-echoes-printed']);
  });

  it('asks for a scan where only the abbreviation was ever available', () => {
    const hints = rankScanHints([
      // Five of the six sampled chains print no code; with nothing remembered
      // either, a scan is the only thing that can ever bind this line.
      settledLine({ lineNo: 1, upc: null, hasMemoryEntry: false }),
      // The register printed a code, so the identity is on the paper.
      settledLine({ lineNo: 2, hasMemoryEntry: false }),
      // No code, but an earlier scan already paired this printed label.
      settledLine({ lineNo: 3, upc: null, hasMemoryEntry: true }),
    ]);
    expect(hints.map((hint) => hint.lineNo)).toEqual([1]);
    expect(hints[0]?.reasons).toEqual(['abbreviation-only']);
  });

  it('hints on payoff alone, and on nothing but provenance', () => {
    const hints = rankScanHints([
      settledLine({ lineNo: 1, priorReceipts: RECURRING_MIN_PRIOR_RECEIPTS }),
      settledLine({
        lineNo: 2,
        priorReceipts: RECURRING_MIN_PRIOR_RECEIPTS - 1,
      }),
      settledLine({ lineNo: 3, totalCents: EXPENSIVE_LINE_CENTS }),
      settledLine({ lineNo: 4, totalCents: EXPENSIVE_LINE_CENTS - 1 }),
      settledLine({ lineNo: 5, humanVerified: false }),
    ]);
    // Neither a staple nor a costly line is in DOUBT: they are where a correct
    // name is worth the most, which is why the ranking is a payoff ranking.
    // Provenance alone still puts a line on the list, at the floor.
    expect(hints.map((hint) => [hint.lineNo, hint.reasons])).toEqual([
      [1, ['recurring']],
      [3, ['expensive']],
      [5, ['never-verified']],
    ]);
  });

  it('raises a withdrawn field and money that does not multiply out', () => {
    const hints = rankScanHints([
      // The seam refused the pack count `6M` claims and the category chosen
      // from letters nobody could read. Both are OUR code's judgment about
      // this line, which is what makes them checkable facts.
      settledLine({ lineNo: 1, withdrawn: ['category', 'quantity'] }),
      settledLine({ lineNo: 2, withdrawn: ['quantity'] }),
      settledLine({ lineNo: 3, arithmeticFailed: true }),
      settledLine({ lineNo: 4 }),
    ]);
    // One withdrawal weighs the same as two: the signal is that our own code
    // disputed the line, not how many fields it took back.
    expect(hints.map((hint) => [hint.lineNo, hint.score])).toEqual([
      [1, SCAN_HINT_WEIGHTS['field-withdrawn']],
      [2, SCAN_HINT_WEIGHTS['field-withdrawn']],
      [3, SCAN_HINT_WEIGHTS['arithmetic-failed']],
    ]);
    expect(hints[0]?.reasons).toEqual(['field-withdrawn']);
  });
});
