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
import {
  assessBrandConsistency,
  brandsAgree,
  companyPrefixOf,
  COMPANY_PREFIX_LENGTH,
  identityWords,
  isBrandPrintedOnLine,
  toGtin13,
  toReceiptIdentityLines,
  type BrandConsistency,
  type ReceiptIdentityLine,
} from '../receipt-product-identity';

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
