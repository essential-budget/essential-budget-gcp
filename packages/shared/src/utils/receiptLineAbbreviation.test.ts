/**
 * The abbreviation key, against real printed lines from all six sampled chains.
 *
 * Every line below is transcribed from a receipt this repository holds: the
 * Walmart lines from `scripts/testing/receipt-golden/golden/
 * grocery-abbreviated-upc.printed.txt`, and the other five from the owner's
 * receipts committed alongside it (`grocery-uncoded-dual-tax-mark.jpg` Publix,
 * `grocery-uncoded-section-headings.jpg` Sprouts, `grocery-uncoded-bracket-tax.jpg`
 * The Fresh Market, `retail-internal-item-number.jpg` Target,
 * `auto-parts-internal-part-code.jpg` AutoZone). Only product lines are
 * reproduced here: no card digits, authorization numbers, addresses or names.
 *
 * The property under test is STABILITY, not prettiness. A key is right when the
 * same product printed on a later receipt from the same store produces the same
 * string, and two different products never produce one. So the tests that
 * matter most are the PAIRS: the same product bought once and bought three
 * times, before and after a price change, on promotion and off it, and with the
 * continuation detail joined by a space or by a newline. Each pair asserts one
 * key; each negative names the product it must not be confused with.
 */

import { describe, it, expect } from 'vitest';
import { normalizeReceiptLineAbbreviation } from './receiptLineAbbreviation';

describe('normalizeReceiptLineAbbreviation: the six sampled chains', () => {
  // Walmart prints a mark, then the price, then a second mark, with the product
  // code between the abbreviation and the first mark.
  it.each([
    ['SBR 8OZ PN     040822346130 F       2.97 N', 'SBR 8OZ PN 040822346130 F'],
    ['DISPSTORBAGS   194346136460         2.96 X', 'DISPSTORBAGS 194346136460'],
    [
      'KG SLTD STX    767707002140 F       4.96 N',
      'KG SLTD STX 767707002140 F',
    ],
  ])('Walmart: %s', (printed, expected) => {
    expect(normalizeReceiptLineAbbreviation(printed)).toBe(expected);
  });

  // Publix prints no per-line code, and TWO marks after the price on a taxable
  // food line.
  it.each([
    ['HONEST KIDS STRWBY        4.49 T F', 'HONEST KIDS STRWBY'],
    ['HK BERRY LMNDE 8PK        4.49 T F', 'HK BERRY LMNDE 8PK'],
    ['SIETE TACO SSNING         2.99 F', 'SIETE TACO SSNING'],
    ['4TH OF JULY BLLOON        3.99 T', '4TH OF JULY BLLOON'],
    ['KOBE CRFT BURGERS        11.49 F', 'KOBE CRFT BURGERS'],
    ['SIETE MAIZ CRN SHL        5.79 F', 'SIETE MAIZ CRN SHL'],
  ])('Publix: %s', (printed, expected) => {
    expect(normalizeReceiptLineAbbreviation(printed)).toBe(expected);
  });

  // Sprouts prints no code and, on a non-taxable line, no mark either.
  it.each([
    ['ORG MINI SWT PEPPERS      5.24', 'ORG MINI SWT PEPPERS'],
    ['CAN WILD SARDINES         3.79', 'CAN WILD SARDINES'],
    ['SPCY LM TORTILLA CHP      3.50', 'SPCY LM TORTILLA CHP'],
    ['NAE GROUND CHICKEN        5.99', 'NAE GROUND CHICKEN'],
    ['BAG PROMPT CHARGE         0.10 T', 'BAG PROMPT CHARGE'],
  ])('Sprouts: %s', (printed, expected) => {
    expect(normalizeReceiptLineAbbreviation(printed)).toBe(expected);
  });

  it.each([
    ['FR2B MLK CHOC SUNC        6.49 T', 'FR2B MLK CHOC SUNC'],
    ['TFM HLF HLF 16OZ          2.49 F', 'TFM HLF HLF 16OZ'],
    ['WILDBRINE RED BEET        8.49 F', 'WILDBRINE RED BEET'],
    ['MOO DC RST ALMOND         1.69 T', 'MOO DC RST ALMOND'],
  ])('The Fresh Market: %s', (printed, expected) => {
    expect(normalizeReceiptLineAbbreviation(printed)).toBe(expected);
  });

  // Target prints its internal item number FIRST and its mark BEFORE the price,
  // with a currency symbol on the money column.
  it.each([
    ['017021939     MSC PEASANT    T   $19.99', '017021939 MSC PEASANT T'],
    ['081020322     MECH PENCIL    T   $2.79', '081020322 MECH PENCIL T'],
    ['284110818     SRGNTO SLICE   FN  $3.39', '284110818 SRGNTO SLICE FN'],
    ['081022054     PEN            T   $1.49', '081022054 PEN T'],
  ])('Target: %s', (printed, expected) => {
    expect(normalizeReceiptLineAbbreviation(printed)).toBe(expected);
  });

  it('AutoZone: an internal part number and a mark the letter table does not know', () => {
    expect(
      normalizeReceiptLineAbbreviation(
        '#000773173 ARMY-STAR-SL        19.99 P',
      ),
    ).toBe('#000773173 ARMY-STAR-SL');
  });
});

describe('normalizeReceiptLineAbbreviation: the columns a till fills in', () => {
  // What a register works out AT THE TILL - how many were rung up, the rate,
  // the offer, the money - is different on the next visit, so none of it can be
  // in the key. These are the shapes `receipt-line-quantity.ts` documents as
  // the ones a register really prints.

  it('gives one key whether one was bought or three (count in its own column)', () => {
    // `EMPANADAS  3  6.75`: the count sits between the description and the
    // money. A key carrying it is a different key on the week you buy four.
    expect(normalizeReceiptLineAbbreviation('EMPANADAS  3  6.75')).toBe(
      'EMPANADAS',
    );
    expect(normalizeReceiptLineAbbreviation('EMPANADAS  4  9.00')).toBe(
      'EMPANADAS',
    );
    expect(normalizeReceiptLineAbbreviation('EMPANADAS  1  2.25')).toBe(
      'EMPANADAS',
    );
  });

  it('gives one key whether the count leads the line or carries a label', () => {
    for (const printed of [
      '3 TACOS 6.75',
      '1 TACOS 2.25',
      'QTY 3 TACOS 6.75',
      '3 TACOS 2.25 6.75',
      '1 TACOS 2.25 2.25',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe('TACOS');
    }
  });

  it('gives one key when the till prints its columns FIRST', () => {
    // A deli or restaurant register prints `COUNT @ RATE` ahead of the
    // description (`receipt-parse.schema.test.ts` carries this exact line as a
    // real register layout). Those merchants print no product code at all, so
    // the abbreviation is the only identity they have: a reader that truncated
    // the line at the `@` would key every one of their products to nothing.
    for (const printed of [
      '2 @ 3.97 CHEESEBURGER 7.94',
      '1 @ 3.97 CHEESEBURGER 3.97',
      '3 @ 3.97 CHEESEBURGER 11.91',
      'CHEESEBURGER 3.97',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe('CHEESEBURGER');
    }
    expect(normalizeReceiptLineAbbreviation('2 @ 1.99 SODA 3.98')).toBe('SODA');
  });

  it('gives one key when a leading phrase carries the QTY label', () => {
    // A register that prints the label only when more than one was rung up
    // would otherwise key the same product two ways - and `QTY` alone clears
    // the length floor, so every product would collapse onto that one string.
    expect(
      normalizeReceiptLineAbbreviation('QTY 2 @ 3.97 CHEESEBURGER 7.94'),
    ).toBe('CHEESEBURGER');
    expect(
      normalizeReceiptLineAbbreviation('QTY 1 @ 3.97 CHEESEBURGER 3.97'),
    ).toBe('CHEESEBURGER');
  });

  it('gives one key when a WEIGHED phrase leads the line', () => {
    // The same excision on the scale's arithmetic: the weight and the rate are
    // this shop's, the product is what is left on either side of them.
    for (const printed of [
      '2.34 LB @ 0.58 /LB BANANAS 1.36',
      '3.11 LB @ 0.58 /LB BANANAS 1.80',
      '2.34 LB @ 0.62 /LB BANANAS 1.45',
      'BANANAS 1.36',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe('BANANAS');
    }
  });

  it('gives one key when a multi-buy offer leads the line', () => {
    for (const printed of [
      '1 @ 10 FOR 10.00 GW ORG LS BLK BNS 1.00 F',
      '1 @ 2 FOR 3.00 GW ORG LS BLK BNS 1.50 F',
      'GW ORG LS BLK BNS',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe(
        'GW ORG LS BLK BNS',
      );
    }
  });

  it('gives one key before and after a price change', () => {
    // Both money columns go: the unit price moves with the shelf price and the
    // extended price moves with both. This is the shape that would otherwise
    // re-key every product in the store on the day a price changes.
    const before = normalizeReceiptLineAbbreviation('TIDE 92 OZ 5.99 11.97');
    expect(before).toBe('TIDE 92 OZ');
    expect(normalizeReceiptLineAbbreviation('TIDE 92 OZ 6.49 12.98')).toBe(
      before,
    );
    expect(normalizeReceiptLineAbbreviation('TIDE 92 OZ 11.97')).toBe(before);
  });

  it('keeps the package size, which is the product, not the visit', () => {
    // The discriminator is what FOLLOWS the number: a size is printed against
    // its unit, a count against the price. Merging two sizes into one key would
    // put one budget's corrected name on the other size for good.
    expect(normalizeReceiptLineAbbreviation('TIDE 46 OZ 5.99 5.99')).toBe(
      'TIDE 46 OZ',
    );
    expect(normalizeReceiptLineAbbreviation('TIDE 46 OZ 5.99 5.99')).not.toBe(
      normalizeReceiptLineAbbreviation('TIDE 92 OZ 5.99 11.97'),
    );
    expect(normalizeReceiptLineAbbreviation('CHIPS 12 CT 4.99')).toBe(
      'CHIPS 12 CT',
    );
    // The same discriminator at the START of the line: `12 CT` is the pack this
    // product comes in, not how many were rung up, because a unit follows it.
    expect(normalizeReceiptLineAbbreviation('12 CT SODA 4.99')).toBe(
      '12 CT SODA',
    );
    expect(
      normalizeReceiptLineAbbreviation(
        'SBR 8OZ PN     040822346130 F       2.97 N',
      ),
    ).toBe('SBR 8OZ PN 040822346130 F');
  });

  it('drops a money column written in the other decimal convention', () => {
    // The committed euro fixture prints `12,50`. Left in, the key would carry
    // that visit's price at every merchant that writes money this way.
    expect(normalizeReceiptLineAbbreviation('PANE 2,5 KG 12,50')).toBe(
      'PANE 2,5 KG',
    );
    expect(normalizeReceiptLineAbbreviation('PANE 2,5 KG 13,90')).toBe(
      'PANE 2,5 KG',
    );
  });
});

describe('normalizeReceiptLineAbbreviation: the shapes that would break a key', () => {
  it('drops the weighed continuation, joined by a newline OR by a space', () => {
    // Walmart's weighed produce: the printed weight, the rate and the extended
    // price are the till's arithmetic for THIS shop. `rawText` is documented as
    // one printed line, but nothing enforces it, and the two live readers of a
    // continuation are both tested with it space-joined
    // (`receipt-line-quantity.test.ts`, `receipt-parse.schema.test.ts`), so the
    // key may not depend on which separator a parse used. Four readings, one
    // key.
    const shops = [
      'BANANAS        000000004011 F\n    2.34 lb @ 0.58 /lb              1.36 O',
      'BANANAS        000000004011 F     2.34 lb @ 0.58 /lb              1.36 O',
      'BANANAS        000000004011 F\n    3.11 lb @ 0.58 /lb              1.80 O',
      'BANANAS        000000004011 F     3.11 lb @ 0.58 /lb              1.80 O',
    ];
    for (const printed of shops) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe(
        'BANANAS 000000004011 F',
      );
    }
  });

  it('drops a multi-buy promo continuation, on either separator', () => {
    // Publix: the item line carries no price at all; the promo line below it
    // carries the offer AND the money. The same beans bought outside the promo
    // print the item line alone, so all three readings must be one key.
    const readings = [
      'GW ORG LS BLK BNS\n1 @ 10 FOR   10.00      1.00 F',
      'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F',
      'GW ORG LS BLK BNS',
    ];
    for (const printed of readings) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe(
        'GW ORG LS BLK BNS',
      );
    }
  });

  it('drops a Sprouts multi-buy continuation the same way', () => {
    for (const printed of [
      'ORG BLACK BEANS           1.50\n  1 @ 2 FOR 3.00',
      'ORG BLACK BEANS           1.50   1 @ 2 FOR 3.00',
      'ORG BLACK BEANS           1.50',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe('ORG BLACK BEANS');
    }
  });

  it('keeps a description that contains the word FOR, on a deli line', () => {
    // The falsifying pair. `FOR` is an ordinary English word, and a deli or
    // restaurant register prints its `COUNT @ RATE` columns FIRST, so a reader
    // that recognized a multi-buy offer by SEARCHING for `FOR` found one inside
    // the description and excised the product along with it: `MEAL FOR 2
    // PEOPLE` and `PIZZA FOR 4 PEOPLE` both keyed to `PEOPLE`. Two different
    // products, one key, at merchants that print no product code - so a
    // correction saved on one is shown on the other, inside the budget, with
    // nothing to tell the user. The offer is recognized only at the fixed
    // offsets a register prints it (`multiBuyOfferSpan`).
    expect(
      normalizeReceiptLineAbbreviation('1 @ 24.99 MEAL FOR 2 PEOPLE 24.99'),
    ).toBe('MEAL FOR 2 PEOPLE');
    expect(
      normalizeReceiptLineAbbreviation('1 @ 19.99 PIZZA FOR 4 PEOPLE 19.99'),
    ).toBe('PIZZA FOR 4 PEOPLE');
    expect(
      normalizeReceiptLineAbbreviation('1 @ 5.99 SOUP FOR ONE PERSON 5.99'),
    ).toBe('SOUP FOR ONE PERSON');
    expect(
      normalizeReceiptLineAbbreviation('1 @ 6.99 STEW FOR ONE PERSON 6.99'),
    ).toBe('STEW FOR ONE PERSON');
    // And the same product on a later visit, at a new price, is still one key.
    expect(
      normalizeReceiptLineAbbreviation('2 @ 26.99 MEAL FOR 2 PEOPLE 53.98'),
    ).toBe('MEAL FOR 2 PEOPLE');
  });

  it('gives distinct keys to distinct products whose names share a tail', () => {
    const keys = [
      '1 @ 24.99 MEAL FOR 2 PEOPLE 24.99',
      '1 @ 19.99 PIZZA FOR 4 PEOPLE 19.99',
      '1 @ 5.99 SOUP FOR ONE PERSON 5.99',
      '1 @ 6.99 STEW FOR ONE PERSON 6.99',
    ].map(normalizeReceiptLineAbbreviation);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain(null);
  });

  it('still drops a real multi-buy offer printed at those offsets', () => {
    // The anchoring narrows the shape; it does not stop refusing the real one.
    // One item bought, `2 FOR 3.00` the promotion: the key is the product on
    // promotion and off it.
    for (const printed of [
      'ORG BLACK BEANS 1 @ 2 FOR 3.00 1.50',
      'ORG BLACK BEANS 1 @ 3 FOR 4.00 1.33',
      'ORG BLACK BEANS 1.50',
    ]) {
      expect(normalizeReceiptLineAbbreviation(printed)).toBe('ORG BLACK BEANS');
    }
  });

  it('keeps a one-letter word that ends a product name', () => {
    // Publix prints `VEGGIE COMBO BRW R`, and its trailing `R` is part of the
    // product, not a tax mark. Stripping short trailing tokens on their own
    // would merge it with any other `VEGGIE COMBO BRW` line.
    expect(
      normalizeReceiptLineAbbreviation('VEGGIE COMBO BRW R        7.99 T F'),
    ).toBe('VEGGIE COMBO BRW R');
  });

  it('keeps trailing letters on a line that prints no price', () => {
    // The money column is what licenses the strip. Publix's promo item lines
    // print no price, and `BN` / `BNS` are what separate the kidney beans from
    // the black beans.
    expect(normalizeReceiptLineAbbreviation('GW ORG L/S KDNY BN')).toBe(
      'GW ORG L/S KDNY BN',
    );
    expect(normalizeReceiptLineAbbreviation('GW ORG L/S PNTO BN')).toBe(
      'GW ORG L/S PNTO BN',
    );
    expect(normalizeReceiptLineAbbreviation('GW ORG LS BLK BNS')).not.toBe(
      normalizeReceiptLineAbbreviation('GW ORG L/S KDNY BN'),
    );
  });

  it('collapses column padding and casing so one product is one key', () => {
    expect(normalizeReceiptLineAbbreviation('  Moo DC   Bar\t\t1.69 T ')).toBe(
      'MOO DC BAR',
    );
  });

  it('strips at most two trailing marks', () => {
    // Three trailing letter groups is not a shape any sampled register prints;
    // treating it as marks would start eating words.
    expect(
      normalizeReceiptLineAbbreviation('HONEST KIDS STRWBY 4.49 T F N'),
    ).toBe('HONEST KIDS STRWBY 4.49 T F N');
  });

  it('strips a negative money column on a discount line', () => {
    expect(normalizeReceiptLineAbbreviation('$5 off        -5.00')).toBe(
      '$5 OFF',
    );
  });
});

describe('normalizeReceiptLineAbbreviation: no key rather than a junk key', () => {
  it.each([
    ['a non-string', null],
    ['undefined', undefined],
    ['a number', 42],
    ['an empty string', ''],
    ['only whitespace', '   \n\t  '],
  ])('%s has no key', (_label, value) => {
    expect(
      normalizeReceiptLineAbbreviation(value as string | null | undefined),
    ).toBeNull();
  });

  it('a line that is only a price has no key', () => {
    expect(normalizeReceiptLineAbbreviation('   5.24 T')).toBeNull();
  });

  it('a line that is only a count, with or without its price, has no key', () => {
    // Nothing on it describes a product, so there is nothing to remember a name
    // against.
    expect(normalizeReceiptLineAbbreviation('3   6.75')).toBeNull();
    expect(normalizeReceiptLineAbbreviation('3')).toBeNull();
  });

  it("a residue of the till's own furniture is no key", () => {
    // `QTY` clears the 3-character floor on its own. Left as a key, every
    // product at a register that prints that label would share one string and
    // one corrected name would be shown on every future line. The same goes
    // for a residue of bare tax marks and for digits with no word in them.
    expect(normalizeReceiptLineAbbreviation('QTY 2 @ 3.97 7.94')).toBeNull();
    expect(normalizeReceiptLineAbbreviation('QTY 3 6.75')).toBeNull();
    expect(normalizeReceiptLineAbbreviation('T F N')).toBeNull();
    expect(normalizeReceiptLineAbbreviation('2 @ 0.58 /LB 1.36')).toBeNull();
  });

  it('two characters of debris cannot become a key', () => {
    expect(normalizeReceiptLineAbbreviation('AB 1.99 T')).toBeNull();
    expect(normalizeReceiptLineAbbreviation('T F')).toBeNull();
  });

  it('three characters can', () => {
    expect(normalizeReceiptLineAbbreviation('PEN 1.49 T')).toBe('PEN');
  });

  it('a block of text too long to be a product line has no key', () => {
    expect(normalizeReceiptLineAbbreviation('X'.repeat(121))).toBeNull();
    expect(normalizeReceiptLineAbbreviation('X'.repeat(120))).toBe(
      'X'.repeat(120),
    );
  });
});
