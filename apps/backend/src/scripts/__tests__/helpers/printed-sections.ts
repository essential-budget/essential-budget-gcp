/**
 * The printed SECTION HEADINGS of the receipt corpus, transcribed from
 * `docs/plans/2026-08-11-receipt-fixture-ground-truth.md` (E.2, R20).
 *
 * Two committed golden fixtures print headings over their lines, and one of the
 * four Arizona photographs prints them too. Nothing here is a per-store rule:
 * it is the record of what the paper prints, kept in ONE place so the prompt
 * tests and the fixture tests police the same transcription and cannot drift
 * apart. The parse path itself never sees any of it (that is the whole of R20).
 */

/** One printed line and the heading it was printed under, or null for none. */
export interface PrintedSectionLine {
  /** The expectation file's anchor: the printed text, exactly as transcribed. */
  anchor: string;
  section: string | null;
}

/**
 * The Sprouts fixture, `grocery-uncoded-section-headings.jpg`. Sixteen item
 * lines print under five headings; the four bag charges print under none, and
 * the reduction line that follows them asserts no identity.
 */
const SECTION_HEADINGS_FIXTURE: PrintedSectionLine[] = [
  { anchor: 'ORG MINI SWT PEPPERS', section: 'PRODUCE' },
  { anchor: 'CAN WILD SARDINES', section: 'GROCERY' },
  { anchor: 'ORG BLACK BEANS', section: 'GROCERY' },
  { anchor: 'ORG BLACK BEANS', section: 'GROCERY' },
  { anchor: 'ORG BLUE CORN CHIPS', section: 'GROCERY' },
  { anchor: 'ORG PINK SLT POPCORN', section: 'GROCERY' },
  { anchor: 'ORG TRI BLEND BEANS', section: 'GROCERY' },
  { anchor: 'ORG TRI BLEND BEANS', section: 'GROCERY' },
  { anchor: 'SPCY LM TORTILLA CHP', section: 'GROCERY' },
  { anchor: 'ELECTROLYTE DRK SNGL', section: 'VITAMINS' },
  { anchor: 'RED BEET SALAD', section: 'DAIRY' },
  { anchor: 'SOY FREE BROWN EGGS', section: 'DAIRY' },
  { anchor: 'SOY FREE BROWN EGGS', section: 'DAIRY' },
  { anchor: 'SPICY KIMCHI', section: 'DAIRY' },
  { anchor: 'NAE GROUND CHICKEN', section: 'POULTRY' },
  { anchor: 'WHOLE YOUNG CHICKEN', section: 'POULTRY' },
  { anchor: 'BAG PROMPT CHARGE', section: null },
  { anchor: 'BAG PROMPT CHARGE', section: null },
  { anchor: 'BAG PROMPT CHARGE', section: null },
  { anchor: 'BAG PROMPT CHARGE', section: null },
];

/**
 * The Target fixture, `retail-internal-item-number.jpg`. Every one of its
 * twelve lines prints under a heading, and its three headings name departments
 * a grocery taxonomy would never reach from the abbreviation alone.
 */
const INTERNAL_ITEM_NUMBER_FIXTURE: PrintedSectionLine[] = [
  { anchor: 'MSC PEASANT', section: 'CLOTHING' },
  { anchor: 'MSC CARDIGAN', section: 'CLOTHING' },
  { anchor: 'MSC CARDIGAN', section: 'CLOTHING' },
  { anchor: 'MSC CARDIGAN', section: 'CLOTHING' },
  { anchor: 'BRA ACCESSOR', section: 'CLOTHING' },
  { anchor: 'SRGNTO SLICE', section: 'GROCERY' },
  { anchor: 'MECH PENCIL', section: 'STATIONERY-OFFICE' },
  { anchor: 'HIGHLIGHTER', section: 'STATIONERY-OFFICE' },
  { anchor: 'PEN', section: 'STATIONERY-OFFICE' },
  { anchor: 'PLANNER', section: 'STATIONERY-OFFICE' },
  { anchor: 'CRAFT TAPE', section: 'STATIONERY-OFFICE' },
  { anchor: 'CRAFT TAPE', section: 'STATIONERY-OFFICE' },
];

/** The committed fixtures whose lines print under headings, by fixture name. */
export const SECTIONED_FIXTURES: Record<string, PrintedSectionLine[]> = {
  'grocery-uncoded-section-headings': SECTION_HEADINGS_FIXTURE,
  'retail-internal-item-number': INTERNAL_ITEM_NUMBER_FIXTURE,
};

/**
 * `weston-sprouts.jpg` (Phoenix AZ), transcribed at E.5 and not a fixture.
 *
 * It is the counter-example that decides the SHAPE of the heading rule: it
 * prints a heading whose own words name tax, and two of its three taxable lines
 * print under no heading at all. A rule that read taxability off headings gets
 * two of the three wrong; the printed `M` marks get all three, and the receipt
 * proves it - 12.99 + 1.99 + 15.99 is the 30.97 base its tax report prints
 * three times, once per taxing jurisdiction.
 */
export interface ArizonaSproutsLine {
  /** The line as printed, mark included, which is what a mark reader sees. */
  rawText: string;
  totalPriceCents: number;
  section: string | null;
  /** What the printed `M` marks and the printed base agree the truth is. */
  isTaxable: boolean;
}

export const ARIZONA_SPROUTS_LINES: ArizonaSproutsLine[] = [
  {
    rawText: 'ORG LIME SQUEEZE 1.29',
    totalPriceCents: 129,
    section: 'PRODUCE',
    isTaxable: false,
  },
  {
    rawText: 'ORGANIC BANANAS 1.84',
    totalPriceCents: 184,
    section: 'PRODUCE',
    isTaxable: false,
  },
  {
    rawText: 'ALPINE SPRING WATER 6.99',
    totalPriceCents: 699,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'APL & BLUBRY BABY FD 2.79',
    totalPriceCents: 279,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'APL & BLUBRY BABY FD 2.79',
    totalPriceCents: 279,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'APL & BLUBRY BABY FD 2.79',
    totalPriceCents: 279,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'APL & BLUBRY BABY FD 2.79',
    totalPriceCents: 279,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'PEPPERMINT MINTS 3.29',
    totalPriceCents: 329,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'PEPPERMINT MINTS 3.29',
    totalPriceCents: 329,
    section: 'GROCERY',
    isTaxable: false,
  },
  {
    rawText: 'DR GOODWIN TONIC 2.00',
    totalPriceCents: 200,
    section: 'DAIRY',
    isTaxable: false,
  },
  {
    rawText: 'DR GOODWIN TONIC 2.00',
    totalPriceCents: 200,
    section: 'DAIRY',
    isTaxable: false,
  },
  {
    rawText: 'DR GOODWIN TONIC 2.00',
    totalPriceCents: 200,
    section: 'DAIRY',
    isTaxable: false,
  },
  {
    rawText: 'ORGANIC WHOLE MILK 6.99',
    totalPriceCents: 699,
    section: 'DAIRY',
    isTaxable: false,
  },
  {
    rawText: 'SWT CRM COCO CREAMER 6.99',
    totalPriceCents: 699,
    section: 'DAIRY',
    isTaxable: false,
  },
  {
    rawText: 'MACARONI SALAD 6.99',
    totalPriceCents: 699,
    section: 'DELI',
    isTaxable: false,
  },
  {
    rawText: 'SMKD MZZARELLA PASTA 6.44',
    totalPriceCents: 644,
    section: 'DELI',
    isTaxable: false,
  },
  {
    rawText: 'SPICY TUNA ROLL 6.00',
    totalPriceCents: 600,
    section: 'DELI',
    isTaxable: false,
  },
  {
    rawText: 'STRAWBERRY MOCHI 3.95',
    totalPriceCents: 395,
    section: 'DELI',
    isTaxable: false,
  },
  {
    rawText: 'VEGGIE ROLL 5.00',
    totalPriceCents: 500,
    section: 'DELI',
    isTaxable: false,
  },
  {
    rawText: 'CRNCHY PEANUT BUTTER 3.99',
    totalPriceCents: 399,
    section: 'BULK',
    isTaxable: false,
  },
  {
    rawText: 'RECYCLED PAPER TOWEL 12.99 M',
    totalPriceCents: 1299,
    section: 'TAXABLE GROCERY',
    isTaxable: true,
  },
  {
    rawText: 'PEPPERONI QUESADILLA 3.99',
    totalPriceCents: 399,
    section: 'FROZEN',
    isTaxable: false,
  },
  {
    rawText: 'SWT & SAVORY NOODLES 5.99',
    totalPriceCents: 599,
    section: 'FROZEN',
    isTaxable: false,
  },
  {
    rawText: 'STRWBRRY ECOPOUF 1.99 M',
    totalPriceCents: 199,
    section: null,
    isTaxable: true,
  },
  {
    rawText: 'VANILLA BODY WASH 15.99 M',
    totalPriceCents: 1599,
    section: null,
    isTaxable: true,
  },
];

/** Its tax report: one base of 30.97, restated per jurisdiction, no rate. */
export const ARIZONA_SPROUTS_TAX = {
  taxCents: 282,
  printedTaxBlocks: [
    { baseCents: 3097, ratePercent: null, taxCents: 173 },
    { baseCents: 3097, ratePercent: null, taxCents: 22 },
    { baseCents: 3097, ratePercent: null, taxCents: 87 },
  ],
  balanceDueCents: 12_398,
};

/**
 * Every heading the corpus prints, from both fixtures and the Arizona receipt.
 *
 * The prompt is checked AGAINST this list rather than built from it: a worked
 * example that used one of these would be teaching the answer key instead of
 * the rule, which is the same trap the classification example (`CHKN NDL SP`,
 * a line no fixture prints) was written to avoid.
 */
export const PRINTED_SECTION_HEADINGS: readonly string[] = [
  ...new Set([
    ...Object.values(SECTIONED_FIXTURES).flatMap((lines) =>
      lines.map((line) => line.section),
    ),
    ...ARIZONA_SPROUTS_LINES.map((line) => line.section),
  ]),
]
  .filter((section): section is string => section !== null)
  .sort();

/**
 * The store names R20 forbids in the prompt and in the parse logic.
 *
 * Every merchant the committed corpus and the ground-truth document name, plus
 * chains they do not, so the grep proves a general rule rather than the absence
 * of the five names that happen to be measured. A fixture whose merchant this
 * list does not cover fails the drift guard in the golden-runner suite.
 *
 * `Target` is here as a bare word. It is a real English word, so a future edit
 * that writes "the target field" in the parse path will redden this: that is
 * the trade R20 asks for, and the parse path has other words available.
 */
export const STORE_NAMES: readonly string[] = [
  'Sprouts',
  'Publix',
  'Fresh Market',
  'Target',
  'AutoZone',
  'Trader Joe',
  "Fry's",
  'Walmart',
  'Araxi Burger Aventura',
  "Collector's Choice Restaurant",
  'Dona Mercedes Restaurant',
  'Firepoint Grill',
  'Five Guys',
  'FourthStreetMill',
  'LANDFALL RESTAURANT',
  'MOONSTAR RESTAURANT',
  'River Village Family Restaurant',
  'Costco',
  'Kroger',
  'Safeway',
  'Aldi',
  'Whole Foods',
  'Wegmans',
  'CVS',
  'Walgreens',
  'Home Depot',
];
