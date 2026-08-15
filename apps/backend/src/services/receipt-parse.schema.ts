/**
 * Receipt parse output contract + deterministic validation
 * (receipt plan 1, sections 7.1 steps 3-4, D8/D9/D11/D12).
 *
 * The vision call returns JSON constrained by `receiptParseJsonSchema`
 * (Gemini structured-output mode), then is Zod-validated here regardless -
 * structured output guarantees syntax, not semantics. All arithmetic
 * validation is pure code so it is fixture-testable like the matcher.
 *
 * All money fields are integer cents, unsigned (app convention).
 */

import { z } from 'zod';
import crypto from 'crypto';
import {
  PRODUCT_TAXONOMY,
  isPrintedProductCode,
  type ReceiptLinePrices,
} from '@my-eb-app/shared';
import {
  assessBrandConsistency,
  type WithdrawnLineField,
} from './receipt-product-identity';
import { printedQuantitySupports } from './receipt-line-quantity';
import {
  mergeWrappedDescriptionLines,
  RECEIPT_RAW_TEXT_MAX_LENGTH,
} from './receipt-line-wrap';

// ============================================================================
// Parse output schema
// ============================================================================

export const receiptParseLineSchema = z.object({
  lineNo: z.number().int().min(1),
  // One printed line, or the whole of a description the register WRAPPED
  // across several of them (R21). The bound is shared with the merge that
  // builds a wrapped line, in `receipt-line-wrap.ts`, so the one thing that
  // constructs a `rawText` cannot construct one this refuses.
  rawText: z.string().min(1).max(RECEIPT_RAW_TEXT_MAX_LENGTH),
  // The printed product code (UPC/EAN/GTIN/PLU), transcribed as printed (D1).
  // Declared BEFORE `name` on purpose: structured output is generated in key
  // order, so the model transcribes the identifier first and derives the name
  // with the code already in context, which is the causal order that fixes
  // "SBR 8OZ PN" -> Sabra (not Sweet Baby Ray's). Null when none is printed.
  upc: z.string().max(20).nullable(),
  name: z.string().max(200).nullable(),
  brand: z.string().max(100).nullable(),
  // The shopping category, and the ONLY line field that leaves the budget: the
  // community rollups aggregate on it. Declared AFTER the three identity keys
  // (`upc`, `name`, `brand`) for the same reason `upc` precedes `name` -
  // structured output is generated in key order, so the model classifies a
  // product it has already RESOLVED instead of classifying the printed
  // abbreviation (D6). That order is half of the rule; the other half is
  // deterministic, in `normalizeParseLineOutput`: an unidentified line carries
  // no category at all.
  canonicalProduct: z.string().max(60).nullable(),
  quantity: z.number().nullable(),
  unit: z.string().max(20).nullable(),
  unitPriceCents: z.number().int().nullable(),
  totalPriceCents: z.number().int(),
  isDiscount: z.boolean(),
  // Was the line taxed? An INTERPRETATION of the tax code printed after the
  // price, not a transcription of it (D-072). The printed notation is
  // merchant-specific (`T`/`F`, `X`/`N`/`O`, and others), which no fixed enum
  // can express, while every consumer of the stored column already reads a
  // boolean. Null when the line prints no tax code after its price.
  isTaxable: z.boolean().nullable(),
  categoryHint: z.string().max(60).nullable(),
});

/**
 * One tax block the receipt PRINTS about itself: the taxable base it names,
 * the rate it names, and the tax it charges. A transcription, never a
 * calculation - which is what makes it usable as evidence against the model's
 * per-line taxability (`corroborateTaxability`).
 *
 * Real registers print all three shapes, so every member is nullable:
 * `T = CA TAX 8.0000% on $106.56  $8.52` names base, rate and tax (Target);
 * `Tax: $114.58 @ 2.5% $2.86` twice over, one block per rate, names all three
 * for each (Trader Joe's); `Sales Tax 0.40 0.03 TT` names a base and a tax but
 * no rate (Sprouts); `STATE TAX @ 7.000 $1.26` names a rate and a tax but no
 * base (AutoZone); and `TAX 0.70` names only the tax (The Fresh Market).
 * Several blocks can also restate ONE base per taxing jurisdiction (Sprouts
 * Phoenix prints 30.97 three times, for state, county and city).
 */
export const receiptPrintedTaxBlockSchema = z.object({
  baseCents: z.number().int().nullable(),
  /** As a percentage, exactly as printed: `7.000 %` is 7, not 0.07. */
  ratePercent: z.number().nullable(),
  taxCents: z.number().int().nullable(),
});

export type ReceiptPrintedTaxBlock = z.infer<
  typeof receiptPrintedTaxBlockSchema
>;

export const receiptParseResultSchema = z.object({
  merchant: z.string().max(200).nullable(),
  storeAddressRaw: z.string().max(400).nullable(), // D11: as printed
  storeCity: z.string().max(100).nullable(),
  storeState: z.string().max(50).nullable(),
  storePostal: z.string().max(12).nullable(),
  storeCountry: z.string().length(2).nullable(), // ISO 3166-1 alpha-2
  receiptDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  subtotalCents: z.number().int().nullable(),
  taxCents: z.number().int().nullable(),
  // Every tax block the receipt prints about itself, in printed order, and an
  // empty array when it prints none. Transcribed, not persisted: it exists so
  // the deterministic layer can check the model's per-line taxability against
  // what the paper says about its own tax (`corroborateTaxability`).
  printedTaxBlocks: z.array(receiptPrintedTaxBlockSchema).max(8).nullable(),
  tipCents: z.number().int().nullable(),
  totalCents: z.number().int().nullable(),
  currency: z.string().length(3).nullable(),
  lineItems: z.array(receiptParseLineSchema).max(200),
  confidence: z.number().min(0).max(1),
});

export type ReceiptParseResult = z.infer<typeof receiptParseResultSchema>;
export type ReceiptParseLine = z.infer<typeof receiptParseLineSchema>;

/**
 * Currency symbols the model writes instead of the ISO 4217 code the schema
 * asks for ("$" observed 3 times in 160 benchmark calls, 2026-07-24).
 */
const CURRENCY_SYMBOL_TO_ISO: Record<string, string> = {
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
};

/**
 * One transcribed code: an optional DIGIT-FREE label ("UPC", "PLU:") in front
 * of a single digit run whose only internal punctuation is the spacing a
 * receipt prints. Anchored at both ends on purpose - see `normalizeUpcDigits`.
 */
const TRANSCRIBED_CODE = /^\D*(\d[\d\s-]*)$/;

/** Spacing a receipt prints inside a code ("0 40822 34613 0", "040-822-..."). */
const CODE_SEPARATORS = /[\s-]+/g;

/**
 * Digits-only view of the product code the model transcribed.
 *
 * Receipts print the code with spaces or hyphens ("0 40822 34613 0"), and the
 * model sometimes copies that spacing or prefixes a label ("UPC 040822346130").
 * Removing those separators is TRANSCRIPTION. Deleting anything else would be
 * INVENTION, which is why the value must be one digit run behind a digit-free
 * label and nothing more: when a small model echoes the whole printed line
 * instead of the code ("SBR 8OZ PN 040822346130"), harvesting every digit out
 * of it manufactures a code that was never printed - the "8" of "8OZ" glued to
 * the real UPC yields a shape-valid EAN-13 (and "12 OZ 040822346130" a
 * shape-valid GTIN-14). That is worse than no code twice over: the per-budget
 * name memory (S7) is keyed on this value, and `stripCodeFromName` would then
 * hunt the display name for a string that does not occur in it, leaving the
 * real digits on screen. So a letter or a decimal point touching the digits
 * yields null: no code beats a wrong code (D1 - transcribe, never repair).
 *
 * `prices` is this line's own money. The prompt now demands a code on every
 * line, so the likeliest model slip is copying the line's price into the field,
 * and a 4-digit price between $30.00 and $49.99 is indistinguishable from a
 * produce PLU by shape alone. Null in, null out; a missing field lands here as
 * null, which is also how the field is repaired when the model omits it.
 */
export function normalizeUpcDigits(
  value: unknown,
  prices?: ReceiptLinePrices,
): string | null {
  if (typeof value !== 'string') return null;
  const transcribed = TRANSCRIBED_CODE.exec(value);
  if (!transcribed) return null;
  const digits = transcribed[1]!.replace(CODE_SEPARATORS, '');
  return isPrintedProductCode(digits, prices) ? digits : null;
}

/**
 * A digit run in a display name, receipt spacing allowed inside it.
 */
const NAME_DIGIT_RUN = /\d(?:[\d\s-]*\d)?/g;

/**
 * Digit count from which a run left in `name` can only be the barcode.
 *
 * A GTIN-length run (12-14) never belongs to a product name, so it is removed
 * even when no code was captured for the line. A PLU-length run is genuinely
 * ambiguous next to real product names ("Charmin 3000 Sheets"), so it stays.
 */
const NAME_LEAKED_CODE_MIN_DIGITS = 12;

/**
 * Deterministic backstop for "never let the code into the name" (D1).
 *
 * The prompt instructs the model to transcribe the digits into `upc` and keep
 * them out of `name`, but a name carrying its own barcode ("Sabra Hummus
 * 040822346130") would be stored, displayed, and searched that way forever.
 * The code CAPTURED for this line is removed wherever its digits appear in
 * order (separators allowed). A GTIN-length run is then removed even when NO
 * code was captured, because the two cases that produce no code - the model
 * echoed the printed line, or the digits failed the contract - are exactly the
 * cases where it also leaves digits in the name, and a 12-14 digit run is never
 * part of a product name. Shorter runs stay, so a legitimate numeric name is
 * intact ("Great Value 2% Milk, 1 Gallon"). A name that was nothing but the
 * code becomes null - the same answer the prompt asks for when a line cannot
 * be identified.
 */
export function stripCodeFromName(
  name: string,
  upc: string | null,
): string | null {
  let out = name;
  if (upc) {
    // Digits only, so nothing here can be a regex metacharacter.
    const separated = upc.split('').join('[\\s-]*');
    out = out.replace(new RegExp(separated, 'g'), ' ');
  }
  out = out.replace(NAME_DIGIT_RUN, (run) => {
    const digits = run.replace(CODE_SEPARATORS, '');
    return digits.length >= NAME_LEAKED_CODE_MIN_DIGITS &&
      isPrintedProductCode(digits)
      ? ' '
      : run;
  });
  out = out
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:./-]+/, '')
    .replace(/[\s,;:./-]+$/, '')
    .trim();
  return out.length > 0 ? out : null;
}

/**
 * The marks printed at the END of a line, read as OPAQUE TOKENS.
 *
 * There is no table of letter meanings here, and there cannot be one. The five
 * committed fixtures and the four Arizona receipts transcribed in
 * `docs/plans/2026-08-11-receipt-fixture-ground-truth.md` print `T`, `F`, `X`,
 * `N`, `O`, `M`, `B`, `P`, `V`, `NP`, `FN`, `TT` and `Blnc` between them, one
 * receipt prints TWO marks after a single price (`4.49 T F`), and one prints
 * its mark to the LEFT of the description. A letter table cannot express that,
 * and every letter it does not know silently becomes "no evidence" - which is
 * how AutoZone's `P` and Publix's two marks disabled the check that D-072 put
 * there. What the marks CAN do without any dictionary is separate the lines:
 * whatever `B` means on a Fry's receipt, it cannot mean taxed on one line and
 * untaxed on the next, and that is the whole of what `corroborateTaxability`
 * asks of them.
 *
 * Anchored after the LAST price on the line, which is what keeps the D-072
 * failure out: a grocery line can print a food / SNAP eligibility flag BEFORE
 * the price and its tax mark after it (`SBR 8OZ PN 040822346130 F 2.97 N`), and
 * reading the first one records food eligibility as taxability. A trailing
 * minus is part of the amount, not a mark (`$10 Off Order 10.00-T`).
 */
const PRINTED_TRAILING_MARKS =
  /\d[.,]\d{2}-?[ \t]*((?:[A-Za-z]{1,2}[ \t]+)*[A-Za-z]{1,2})[ \t]*$/;

/**
 * Measure abbreviations that print where a mark prints and are not one.
 *
 * `CHIPS 2.99 EA` and `2.34 lb @ 0.58 /lb 1.36 OZ` end in a unit, and a unit
 * says nothing about tax. Reading one as a mark would group two unrelated lines
 * together and withdraw a taxability neither of them contradicts. This is a
 * list of UNITS, not of tax notations: nothing here decides taxability, and
 * adding to it never changes what a mark MEANS.
 */
const MEASURE_ABBREVIATIONS = new Set([
  'EA',
  'LB',
  'KG',
  'OZ',
  'CT',
  'PK',
  'GM',
  'ML',
  'DZ',
  'PC',
  'QT',
  'PT',
  'GA',
  'FT',
  'YD',
]);

/**
 * The printed marks on one line, upper-cased, de-duplicated and sorted, or null
 * when the line prints none this code can see (most receipts, and every line
 * whose mark prints before the price).
 */
export function readPrintedTaxMarks(rawText: unknown): string[] | null {
  if (typeof rawText !== 'string') return null;
  const match = PRINTED_TRAILING_MARKS.exec(rawText);
  if (!match) return null;
  const tokens = match[1]!
    .trim()
    .split(/[ \t]+/)
    .map((token) => token.toUpperCase());
  if (tokens.some((token) => MEASURE_ABBREVIATIONS.has(token))) return null;
  return [...new Set(tokens)].sort();
}

/**
 * Slack when the receipt's printed tax is compared with the tax its own printed
 * base and rate produce, in cents.
 *
 * One cent, because a register can charge from a BRACKET TABLE rather than by
 * multiplication. The Fresh Market fixture is the case: its taxable lines are
 * 9.87, which at the 7.000% AutoZone prints in the same county is 0.6909, and
 * the receipt prints 0.70. Two cents would start accepting a wrong taxable set
 * on a small basket, so this stays at the smallest value the paper needs.
 */
export const TAX_CORROBORATION_TOLERANCE_CENTS = 1;

/**
 * The band a rate DERIVED from the receipt must fall in, as a percentage.
 *
 * Not a jurisdiction table and never a source for a rate: the rate always comes
 * off the receipt (the four Arizona receipts run at 2.5%, 9.2%, 9.1% and 6.3%
 * in ONE state, and two of them print the same ZIP at different rates, so no
 * table could supply it). These are the bounds outside which the implied rate
 * is evidence that the claimed taxable BASE is wrong rather than evidence about
 * any jurisdiction: a claim that taxes almost nothing on a receipt with real
 * tax implies a rate no register charges, and a claim that taxes the whole
 * basket where only part of it was taxed implies one no register charges
 * either.
 */
const MIN_PLAUSIBLE_TAX_RATE_PERCENT = 1;
const MAX_PLAUSIBLE_TAX_RATE_PERCENT = 13;

/**
 * The upper bound is set by the failure it exists to catch. Subtracting a
 * per-line savings ledger from the Phoenix Fry's basket a second time - the
 * reading this slice reversed - leaves a base that implies between 13 and 15
 * percent, depending on which ledger lines are attributed to which taxed line,
 * where the untouched base implies the 9.1% the neighbouring Sprouts receipt
 * prints. A combined US rate does reach 11-12% on prepared food in a few
 * cities, so the bound sits above those and below the double-counted base. A
 * real receipt above it loses its taxability rather than recording a wrong one,
 * which is the trade this rule is meant to make.
 */

/** Why a receipt's per-line taxability could not be corroborated. */
export type TaxWithholdReason =
  /** No printed mark distinguishes the lines the claim says were taxed. */
  | 'printed-marks-contradict'
  /** The receipt charged tax and the claim leaves nothing to charge it on. */
  | 'no-taxable-base'
  /** The claim taxes lines on a receipt that printed no tax. */
  | 'no-printed-tax'
  /** The claimed base is not the base the receipt prints. */
  | 'printed-base'
  /** The receipt's own base and rate do not produce the tax it printed. */
  | 'printed-rate'
  /** The claimed base implies a rate no register charges. */
  | 'implausible-rate';

export interface TaxCorroborationLine {
  rawText: string | null;
  totalPriceCents: number;
  isDiscount: boolean;
  isTaxable: boolean | null;
}

export interface TaxCorroborationInput {
  taxCents: number | null;
  printedTaxBlocks: ReceiptPrintedTaxBlock[];
  lineItems: TaxCorroborationLine[];
}

export interface TaxCorroboration {
  /** Per line, in input order: the claim that survived, or null. */
  taxability: Array<boolean | null>;
  /** Empty when the receipt corroborates every claim exactly as made. */
  reasons: TaxWithholdReason[];
}

/**
 * The taxable base the claim implies, in cents (rules 2 and 3 of E.1).
 *
 * A line amount is taken as ALREADY NET of the savings printed under it,
 * because that is what the paper does: on the Phoenix Fry's receipt the printed
 * line amounts plus the printed tax equal the printed balance exactly
 * (158.21 + 3.30 = 161.51) with nothing subtracted, and the `SC` ledger under
 * those lines sums to the printed TOTAL SAVINGS instead. Subtracting it a
 * second time would give a base of 24.19 and an implied 13.6%.
 *
 * An ORDER-LEVEL reduction is different, and it does move the base. Two shapes
 * prove it. The Anthem Fry's receipt prints `$10 Off Order 10.00-T`, carrying
 * the same mark as the taxed lines: 53.61 - 10.00 = 43.61 at 6.3% is the 2.75
 * that prints, where the undiscounted 53.61 gives 3.38. AutoZone prints no mark
 * on its discount but taxes a DISCOUNTED SUBTOTAL: 19.99 - 2.00 = 17.99 at
 * 7.000% is the 1.26 that prints. So a reduction comes off the base when it is
 * itself claimed taxable, or when every item on the receipt is taxable and
 * there is nothing else it could have reduced.
 */
function taxableBaseCents(
  lines: TaxCorroborationLine[],
  taxability: Array<boolean | null>,
): number {
  const itemIndexes = lines
    .map((line, index) => index)
    .filter((index) => !lines[index]!.isDiscount);
  const everyItemTaxed =
    itemIndexes.length > 0 &&
    itemIndexes.every((index) => taxability[index] === true);
  let base = 0;
  lines.forEach((line, index) => {
    const amount = Math.abs(line.totalPriceCents);
    if (line.isDiscount) {
      if (taxability[index] === true || everyItemTaxed) base -= amount;
      return;
    }
    if (taxability[index] === true) base += amount;
  });
  return base;
}

/**
 * The base the receipt PRINTS for itself, or null when it prints none.
 *
 * Several blocks naming DIFFERENT bases partition the basket, so they add up
 * (Trader Joe's 114.58 at 2.5% and 5.99 at 9.2%, which together are its 21
 * line amounts to the cent). Several blocks naming the SAME base are one base
 * reported per taxing jurisdiction, so it is that base, not three times it
 * (Sprouts Phoenix prints 30.97 for state, county and city).
 */
function printedTaxBaseCents(blocks: ReceiptPrintedTaxBlock[]): number | null {
  if (blocks.length === 0) return null;
  const bases = blocks.map((block) => block.baseCents);
  if (bases.some((value) => typeof value !== 'number')) return null;
  const distinct = [...new Set(bases as number[])];
  return distinct.length === 1
    ? distinct[0]!
    : (bases as number[]).reduce((sum, value) => sum + value, 0);
}

/**
 * Check the model's per-line taxability against the receipt's own tax
 * arithmetic, and WITHDRAW what the receipt does not support (E.1, D-072).
 *
 * Detection only, in both directions: this never authors a taxability the model
 * did not report, and never flips one. Which side of a disagreement is right
 * cannot be established from the paper - the model may have read a mark this
 * code cannot see, and the receipt may print a mark the model misread - so a
 * value the receipt contradicts becomes null, an honest "unknown" the tax
 * allocation already handles, rather than a confident value with nothing behind
 * it.
 *
 * Two independent checks, because neither is sufficient alone:
 *
 * 1. **The printed marks**, as opaque tokens. Something the register printed
 *    has to separate the lines it taxed from the lines it did not, and when
 *    nothing does, the marks are in question and go. This is what sees a wrong
 *    answer the money is blind to: swapping the taxability of two lines of
 *    equal amount leaves every total on the receipt unchanged.
 * 2. **The money.** The claimed base must be the base the receipt prints, and
 *    with the receipt's own rate it must reproduce the tax the receipt printed.
 *    This is what sees a wrong answer the marks are blind to: on a register
 *    whose marks print before the price, or that prints none at all, there is
 *    nothing to group by.
 *
 * Where neither can settle it, the taxability is withheld rather than asserted.
 * A widened tolerance would be the wrong repair.
 */
export function corroborateTaxability(
  input: TaxCorroborationInput,
): TaxCorroboration {
  const lines = input.lineItems;
  const taxability = lines.map((line) => line.isTaxable);
  const reasons: TaxWithholdReason[] = [];
  const withdrawAll = (reason: TaxWithholdReason): TaxCorroboration => {
    reasons.push(reason);
    return { taxability: taxability.map(() => null), reasons };
  };

  // 1. The printed marks. Every line the claim says was TAXED and that prints
  // marks at all must carry a token that no line the claim says was NOT taxed
  // carries: that token is this register's taxable mark, whatever letter it
  // turns out to be. The rule cannot be the simpler "no token appears on both
  // sides", because Publix prints two marks on its taxed lines (`4.49 T F`)
  // and the second of them, the food flag, prints on untaxed lines too. Lines
  // that print no mark are not evidence either way and are left to the money.
  const marksPerLine = lines.map((line) => readPrintedTaxMarks(line.rawText));
  const untaxedTokens = new Set<string>();
  marksPerLine.forEach((marks, index) => {
    if (marks === null || taxability[index] !== false) return;
    for (const token of marks) untaxedTokens.add(token);
  });
  const unexplained = marksPerLine.some(
    (marks, index) =>
      marks !== null &&
      taxability[index] === true &&
      marks.every((token) => untaxedTokens.has(token)),
  );
  if (unexplained) {
    // Which side is wrong is not knowable from the paper, so every line whose
    // notation is in question loses its claim.
    reasons.push('printed-marks-contradict');
    marksPerLine.forEach((marks, index) => {
      if (marks !== null) taxability[index] = null;
    });
  }

  // 2. The money.
  const tax = input.taxCents;
  const taxesSomething = taxability.some((value) => value === true);
  if (tax === null || tax === 0) {
    return taxesSomething
      ? withdrawAll('no-printed-tax')
      : { taxability, reasons };
  }
  const base = taxableBaseCents(lines, taxability);
  if (!taxesSomething || base <= 0) return withdrawAll('no-taxable-base');

  const printedBase = printedTaxBaseCents(input.printedTaxBlocks);
  if (
    printedBase !== null &&
    Math.abs(printedBase - base) > TAX_CORROBORATION_TOLERANCE_CENTS
  ) {
    return withdrawAll('printed-base');
  }

  const blocks = input.printedTaxBlocks;
  const ratesPrinted =
    blocks.length > 0 &&
    blocks.every((block) => typeof block.ratePercent === 'number');
  const basesUsable = blocks.length === 1 || printedBase !== null;
  if (ratesPrinted && basesUsable) {
    const expected = blocks.reduce(
      (sum, block) =>
        sum +
        Math.round(((block.baseCents ?? base) * block.ratePercent!) / 100),
      0,
    );
    return Math.abs(expected - tax) > TAX_CORROBORATION_TOLERANCE_CENTS
      ? withdrawAll('printed-rate')
      : { taxability, reasons };
  }

  // No rate printed: the rate the claim implies is all the receipt offers, and
  // the only thing that can be asked of it is that a register could charge it.
  const lowestImplied =
    ((tax - TAX_CORROBORATION_TOLERANCE_CENTS) * 100) / base;
  const highestImplied =
    ((tax + TAX_CORROBORATION_TOLERANCE_CENTS) * 100) / base;
  if (
    highestImplied < MIN_PLAUSIBLE_TAX_RATE_PERCENT ||
    lowestImplied > MAX_PLAUSIBLE_TAX_RATE_PERCENT
  ) {
    return withdrawAll('implausible-rate');
  }
  return { taxability, reasons };
}

/**
 * Does this line's own money corroborate a claimed count?
 *
 * The printed unit price times the count must make the printed total, which is
 * exactly the test `findLineMathFailures` already applies to every line, so it
 * is REUSED here rather than restated: one tolerance, one half-cent rule, one
 * place to change them. The difference is the direction. That function asks
 * whether the money CONTRADICTS the line (and stays silent when there is no
 * unit price to check against); this asks whether the money SUPPORTS it, so a
 * missing or zero unit price is "no evidence", not "no problem".
 */
function moneyCorroboratesQuantity(
  quantity: number,
  unitPriceCents: unknown,
  totalPriceCents: unknown,
): boolean {
  if (typeof unitPriceCents !== 'number' || unitPriceCents <= 0) return false;
  if (typeof totalPriceCents !== 'number') return false;
  return (
    findLineMathFailures([
      {
        lineNo: 1,
        quantity,
        unitPriceCents,
        totalPriceCents,
        isDiscount: false,
      },
    ]).length === 0
  );
}

/**
 * A count the line does not support: an invented pack count (D7, S6).
 *
 * Judged ONLY on whole counts above one, and that boundary is the rule's whole
 * safety margin:
 *   - `1` is free either way - one package priced per package - so there is
 *     nothing to withdraw and no reason to risk it.
 *   - A FRACTIONAL quantity comes off a scale (`2.34 lb`). A marketing claim
 *     does not produce 2.34 of anything, so a fraction is never the failure
 *     this rule is looking for, and withdrawing one would throw away the most
 *     precisely measured line on the receipt.
 *
 * Above one and whole, the count must be corroborated by the line's own money
 * or stated in the printed text. `6M` on a paper-towel pack is neither: `M` is
 * not a unit, the pack claim is not a count, and nothing on the line multiplies
 * out to the total.
 */
function isUnsupportedPackCount(line: Record<string, unknown>): boolean {
  const quantity = line['quantity'];
  if (typeof quantity !== 'number' || !Number.isFinite(quantity)) return false;
  if (!Number.isInteger(quantity) || quantity <= 1) return false;
  if (
    moneyCorroboratesQuantity(
      quantity,
      line['unitPriceCents'],
      line['totalPriceCents'],
    )
  ) {
    return false;
  }
  return !printedQuantitySupports(line['rawText'], quantity);
}

/**
 * Did the line CLAIM a shopping category, or was there simply never one?
 *
 * The difference is the whole point of the withdrawal record: only a value the
 * seam took AWAY is evidence about the line. A non-empty string is a value that
 * would have been stored; a null, a missing key and an empty string are not,
 * and neither is a malformed value, which fails the parse a moment later.
 */
function claimsCategory(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Normalize one raw line item in place: the printed code becomes digits-only
 * (or null), a code the model leaked into the display name is removed, a
 * shopping category claimed for a line the parse never identified is
 * withdrawn, and so is a pack count nothing on the line supports.
 *
 * Returns WHAT IT TOOK BACK, because a withdrawal is invisible afterwards: the
 * fields are nulled in place, so a category this seam refused and a category
 * the model never returned are the same line to everything downstream. The
 * ranking in `receipt-product-identity.ts` reads that difference (`rankScanHints`,
 * `field-withdrawn`, R16) and cannot recover it from the line.
 *
 * Taxability is NOT decided here, and never appears in the record. It is the
 * one line field whose evidence is receipt-wide - the printed tax, the printed
 * base, the marks on the OTHER lines - so it is settled once for the whole
 * parse, in `applyTaxCorroboration`, which CORRECTS a claim rather than
 * withdrawing it.
 */
function normalizeParseLineOutput(
  line: Record<string, unknown>,
): WithdrawnLineField[] {
  const total = line['totalPriceCents'];
  const unit = line['unitPriceCents'];
  const upc = normalizeUpcDigits(line['upc'], {
    totalCents: typeof total === 'number' ? total : null,
    unitCents: typeof unit === 'number' ? unit : null,
  });
  line['upc'] = upc;
  const name = line['name'];
  // A non-string name is left untouched so Zod still rejects a genuinely
  // malformed line instead of it being silently nulled here.
  if (typeof name === 'string') {
    line['name'] = stripCodeFromName(name, upc);
  }
  // Classification follows identity (D6), deterministically as well as by key
  // order: when the line was NOT identified - `name` null, absent, or nulled
  // just above because it held nothing but the printed code - the only thing a
  // category could have been chosen from is the printed abbreviation, and that
  // is exactly the D-073 failure ("KG SLTD STX", salted pretzel sticks, filed
  // as `buns and rolls` from the letters "STX").
  //
  // It is WITHDRAWN rather than kept, because this is the one line field that
  // leaves the budget. `receipt-contribution.job.ts` aggregates on
  // `product_canonical` and skips a NULL one, so withdrawing costs this line's
  // price one data point, while keeping a category guessed from letters nobody
  // could read puts that price on a DIFFERENT product for every user in the
  // geography - and identically for every user, since the same abbreviation
  // through the same prompt misfires the same way (D7: silence beats a
  // confident wrong value on anything that leaves the budget).
  const withdrawn: WithdrawnLineField[] = [];
  if (typeof line['name'] !== 'string') {
    // Recorded only when the line CLAIMED one. The assignment below runs either
    // way, and on most unidentified lines it overwrites a null with a null:
    // recording that would fire `field-withdrawn` on every unnamed line on
    // every receipt, which says nothing about the line and flattens the
    // ranking it feeds. A claim is a value that would have been STORED, so it
    // is a non-empty string; anything else is Zod's to reject.
    if (claimsCategory(line['canonicalProduct'])) withdrawn.push('category');
    line['canonicalProduct'] = null;
  }
  // Refuse to keep a pack count the line never stated (D7). `unit` goes with
  // it: it is the unit OF that count, so leaving `ct` or `rolls` behind would
  // let `priceReceiptLine` build a per-unit rate on a count that has just been
  // judged unsupported - the same wrong number, one field over. With both null
  // the line prices per PACKAGE, which is all the receipt actually said.
  //
  // No claim check here: `isUnsupportedPackCount` is already false unless the
  // line carried a whole count above one, so reaching this branch IS the claim.
  if (isUnsupportedPackCount(line)) {
    withdrawn.push('quantity');
    line['quantity'] = null;
    line['unit'] = null;
  }
  return withdrawn;
}

/**
 * Read the printed tax blocks off a raw parse response, defensively: this runs
 * BEFORE validation, so every member can be anything at all.
 */
function readPrintedTaxBlocks(value: unknown): ReceiptPrintedTaxBlock[] {
  if (!Array.isArray(value)) return [];
  const blocks: ReceiptPrintedTaxBlock[] = [];
  for (const entry of value) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const block = entry as Record<string, unknown>;
    const numberOrNull = (field: string): number | null => {
      const raw = block[field];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    };
    blocks.push({
      baseCents: numberOrNull('baseCents'),
      ratePercent: numberOrNull('ratePercent'),
      taxCents: numberOrNull('taxCents'),
    });
  }
  return blocks;
}

/**
 * Apply `corroborateTaxability` to a raw parse response, in place.
 *
 * Only a WITHDRAWAL is written back, and only onto a line that claimed
 * something: a line whose `isTaxable` the model omitted entirely keeps no key
 * at all, so the contract check that catches a fixture missing the field still
 * fails instead of being quietly repaired here.
 */
function applyTaxCorroboration(
  record: Record<string, unknown>,
  lineItems: unknown[],
): void {
  const lines: TaxCorroborationLine[] = [];
  for (const entry of lineItems) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      return;
    }
    const line = entry as Record<string, unknown>;
    const total = line['totalPriceCents'];
    const claimed = line['isTaxable'];
    // Anything malformed here is Zod's to reject, with the whole parse. The
    // corroboration reads money and marks off EVERY line, so it cannot draw a
    // conclusion from a receipt it can only partly read.
    if (typeof total !== 'number' || !Number.isFinite(total)) return;
    if (
      claimed !== null &&
      claimed !== undefined &&
      typeof claimed !== 'boolean'
    ) {
      return;
    }
    lines.push({
      rawText: typeof line['rawText'] === 'string' ? line['rawText'] : null,
      totalPriceCents: total,
      isDiscount: line['isDiscount'] === true,
      isTaxable: typeof claimed === 'boolean' ? claimed : null,
    });
  }
  if (lines.length === 0) return;
  const tax = record['taxCents'];
  const { taxability } = corroborateTaxability({
    taxCents: typeof tax === 'number' && Number.isFinite(tax) ? tax : null,
    printedTaxBlocks: readPrintedTaxBlocks(record['printedTaxBlocks']),
    lineItems: lines,
  });
  taxability.forEach((value, index) => {
    if (value === lines[index]!.isTaxable) return;
    (lineItems[index] as Record<string, unknown>)['isTaxable'] = value;
  });
}

/**
 * What the repair seam took back, keyed by the line's `lineNo`.
 *
 * A line the seam left alone is ABSENT rather than mapped to an empty list, so
 * "nothing was withdrawn" and "this line was not in the parse" read the same
 * way to a caller: `withdrawn.get(lineNo) ?? []`.
 *
 * Keyed by `lineNo`, like every other per-line fact a caller assembles about a
 * receipt (`pairedProductsByLine`, `findLineMathFailures`), so a caller that
 * has filtered or reordered the lines can still ask about one. Two lines
 * sharing a `lineNo` is not something the schema forbids, so their withdrawals
 * are UNIONED rather than one replacing the other - the same resolution
 * `findLineMathFailures` gives the sibling signal, which lists a `lineNo` once
 * per failing line.
 */
export type WithdrawnParseFieldsByLine = ReadonlyMap<
  number,
  readonly WithdrawnLineField[]
>;

/** A repaired parse response, and what repairing it took back. */
export interface RepairedReceiptParse {
  /** The repaired response: the SAME object that was passed in, mutated. */
  value: unknown;
  /** What the seam withdrew, by `lineNo`. Empty when it withdrew nothing. */
  withdrawn: WithdrawnParseFieldsByLine;
}

/**
 * Repair recoverable model slips in a raw parse response before validation,
 * and report what the repair TOOK BACK.
 *
 * The wire schema sent to Gemini is structure-only (see stripBoundsForGemini),
 * so shape rules like "storeCountry is exactly 2 letters" and "currency is a
 * 3-letter code" exist only in the Zod layer, and the model occasionally slips
 * on exactly these metadata fields: the currency code written into the country
 * field ("INR", once in 48 calls, 2026-07-23) and the currency symbol written
 * instead of the code ("$", 3 times in 160 calls, 2026-07-24). Rejecting an
 * entire billed parse over either is worse than repairing: a known symbol maps
 * to its ISO code, valid codes are uppercased, and anything else becomes null
 * (both fields are nullable and every consumer treats null as unknown).
 * Financial fields stay strict.
 *
 * Across lines it first folds a description the register WRAPPED over several
 * printed lines back into the one item it always was (R21, `receipt-line-wrap.ts`),
 * so the repairs below and every reader after them see one item where one was
 * rung up.
 *
 * Per line it also normalizes the printed product code to digits (D1), removes
 * a code the model leaked into the display name, withdraws a shopping category
 * claimed for a line that was never identified (D6/D-073), and withdraws a pack
 * count nothing on the line supports (D7). Then, once for the whole receipt, it
 * withdraws a taxability the receipt's own tax arithmetic does not support
 * (D-072, E.1). This is the ONE seam where a raw parse response is
 * repaired, so the eval harness runs it too
 * (`scripts/lib/live-receipt-parse.ts`) and measures what users actually get.
 *
 * IT ALSO RECORDS THE WITHDRAWALS, because they leave no trace in the response
 * itself: the fields are nulled in place, so afterwards a value this seam
 * REFUSED and a value the model never returned are the same line. `rankScanHints`
 * ranks on exactly that difference (`field-withdrawn`, R16) and cannot recover
 * it, so anything building a `ScanHintLine` takes it from here
 * (`withdrawn.get(lineNo) ?? []`). A caller that only wants the repaired
 * response uses `normalizeReceiptParseOutput`, which is this function with the
 * record dropped.
 *
 * NO PRODUCTION CALLER TAKES IT YET, and the reason is recorded here rather
 * than left to be rediscovered (C.7). The one place a `ScanHintLine` is built
 * is `rankStoredLineScanHints` in `routes/receipts.ts`, which runs on the
 * receipt DETAIL read - days after the parse, over the STORED rows. This record
 * is produced before those rows are written and nothing persists it, and it
 * cannot be reconstructed from what was: the withdrawal nulls the field, so the
 * stored line is byte-identical to a line that claimed nothing. Making
 * `field-withdrawn` fire is therefore a migration (the record stored beside the
 * line, written by `replaceLineItems`, returned by `getLineItemsView`), not a
 * caller that forgot to ask. The tests in
 * `__tests__/receipt-parse.withdrawals.test.ts` drive this seam into
 * `rankScanHints` directly, which is the whole of the proof that the signal
 * works once something can see it.
 */
export function repairReceiptParseOutput(value: unknown): RepairedReceiptParse {
  const withdrawn = new Map<number, readonly WithdrawnLineField[]>();
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { value, withdrawn };
  }
  const record = value as Record<string, unknown>;
  const country = record['storeCountry'];
  if (typeof country === 'string') {
    const trimmed = country.trim().toUpperCase();
    record['storeCountry'] = /^[A-Z]{2}$/.test(trimmed) ? trimmed : null;
  }
  const currency = record['currency'];
  if (typeof currency === 'string') {
    const trimmed = currency.trim();
    const mapped = CURRENCY_SYMBOL_TO_ISO[trimmed] ?? trimmed.toUpperCase();
    record['currency'] = /^[A-Z]{3}$/.test(mapped) ? mapped : null;
  }
  const lineItems = record['lineItems'];
  if (Array.isArray(lineItems)) {
    // A wrapped description is folded FIRST, so everything below reads one
    // item where the register printed one (R21). Order is load-bearing in both
    // directions: the per-line repairs judge a quantity and a leaked code
    // against the line's printed text, which is only complete once the wrap is
    // whole, and the taxability corroboration counts the lines a receipt
    // actually rang up, which a moneyless tail is not.
    const merged = mergeWrappedDescriptionLines(lineItems);
    record['lineItems'] = merged;
    for (const line of merged) {
      if (line === null || typeof line !== 'object' || Array.isArray(line)) {
        continue;
      }
      const raw = line as Record<string, unknown>;
      const fields = normalizeParseLineOutput(raw);
      if (fields.length === 0) continue;
      // Read AFTER the fold, which restates the printed order over the lines
      // that survived it, so the key is the number the validated line will
      // carry rather than the one the model happened to send.
      const lineNo = raw['lineNo'];
      if (
        typeof lineNo !== 'number' ||
        !Number.isInteger(lineNo) ||
        lineNo < 1
      ) {
        continue;
      }
      withdrawn.set(lineNo, [...(withdrawn.get(lineNo) ?? []), ...fields]);
    }
    applyTaxCorroboration(record, merged);
  }
  return { value, withdrawn };
}

/**
 * The repaired response alone, for every caller that has no use for the
 * withdrawal record: the eval harness, the benchmark fixtures and the parse
 * service all want the repaired JSON and nothing else.
 *
 * `repairReceiptParseOutput` is where the repairs are documented and done.
 */
export function normalizeReceiptParseOutput(value: unknown): unknown {
  return repairReceiptParseOutput(value).value;
}

/**
 * Strip bound keywords (maxItems, min/maxLength, minimum/maximum, etc.)
 * from a JSON schema before sending it to Gemini's structured-output
 * mode. Found live by the golden-receipt suite 2026-06-12: Gemini
 * compiles the schema into a constrained-decoding grammar, and maxItems
 * combined with a complex array item schema exceeds its budget, failing
 * the whole request with 400 INVALID_ARGUMENT. The wire schema only
 * needs STRUCTURE (types, nullability, enums, required); all bounds are
 * enforced on our side by the Zod schema after parsing, which was
 * already the design ("structured output guarantees syntax, not
 * semantics"). Exported for tests.
 */
const GEMINI_UNSUPPORTED_BOUNDS = new Set([
  'maxItems',
  'minItems',
  'maxLength',
  'minLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  '$schema',
]);

export function stripBoundsForGemini(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripBoundsForGemini);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (GEMINI_UNSUPPORTED_BOUNDS.has(key)) continue;
    out[key] = stripBoundsForGemini(value);
  }
  return out;
}

/**
 * JSON schema handed to Gemini's structured-output mode
 * (responseJsonSchema). Built from the Zod schema so the two can never
 * drift, then stripped to structure-only (see stripBoundsForGemini).
 */
export const receiptParseJsonSchema = stripBoundsForGemini(
  z.toJSONSchema(receiptParseResultSchema),
) as Record<string, unknown>;

// ============================================================================
// Deterministic validation (plan 7.1 step 4) - pure, fixture-testable
// ============================================================================

/** Rounding slack for receipt-level reconciliation, in cents. Covers
 * per-line tax rounding and weighed-item rounding on real receipts. */
export const RECONCILE_TOLERANCE_CENTS = 2;

/** Line-level slack for quantity x unit price, in cents. */
export const LINE_MATH_TOLERANCE_CENTS = 2;

/** Parses older than this are flagged date-insane (thermal-paper OCR
 * produces wild years); future dates beyond tomorrow are flagged too. */
export const DATE_SANITY_PAST_YEARS = 10;

/** Overall confidence below this lands the receipt in review. */
export const PARSE_CONFIDENCE_THRESHOLD = 0.8;

export interface ReceiptValidation {
  /** Lines (net of discounts) sum to subtotal AND subtotal+tax(+tip) = total. */
  receiptLevelOk: boolean;
  /** lineNo values where quantity x unit_price misses total_price. */
  lineLevelFailures: number[];
  /** Receipt date missing, >10y old, or beyond tomorrow. */
  dateSane: boolean;
  /**
   * lineNo values where ONE printed product code was read as two different
   * brands (S4, D5 tier A). Only this tier of the brand check blocks: the
   * weaker company-prefix tier is measured on the golden fixtures instead,
   * because an ordinary multi-brand owner produces the same shape while both
   * lines are correct (`receipt-product-identity.ts`). "Two different brands"
   * is decided by `brandsAgree`, which reconciles one brand's spellings
   * (spacing, apostrophe, accent, possessive S, the register's initials) but
   * not a nickname against a legal name - see its docstring for that residual.
   */
  brandContradictionLines: number[];
  /** All of the above plus the confidence threshold. */
  autoFileEligible: boolean;
}

/**
 * Receipt-level reconciliation: line items (discounts negative) must sum to
 * the subtotal, and subtotal + tax (+ tip) must reconcile to the total.
 * When the receipt prints no subtotal, lines are reconciled against
 * (total - tax - tip) instead.
 */
export function reconcileReceiptTotals(parse: {
  subtotalCents: number | null;
  taxCents: number | null;
  tipCents: number | null;
  totalCents: number | null;
  lineItems: Array<{ totalPriceCents: number; isDiscount: boolean }>;
}): boolean {
  if (parse.totalCents === null) return false;
  // Need at least one line item OR a printed subtotal to reconcile against.
  // With neither, effectiveSubtotal is derived from the total and the final
  // equation becomes a tautology (any invented total/tax would "reconcile").
  if (parse.lineItems.length === 0 && parse.subtotalCents === null) {
    return false;
  }
  const tax = parse.taxCents ?? 0;
  const tip = parse.tipCents ?? 0;

  const lineSum = parse.lineItems.reduce(
    (sum, line) =>
      sum +
      (line.isDiscount
        ? -Math.abs(line.totalPriceCents)
        : Math.abs(line.totalPriceCents)),
    0,
  );

  const effectiveSubtotal = parse.subtotalCents ?? parse.totalCents - tax - tip;

  if (parse.lineItems.length > 0) {
    if (Math.abs(lineSum - effectiveSubtotal) > RECONCILE_TOLERANCE_CENTS) {
      return false;
    }
  }
  return (
    Math.abs(effectiveSubtotal + tax + tip - parse.totalCents) <=
    RECONCILE_TOLERANCE_CENTS
  );
}

/**
 * Line-level check: for lines carrying both quantity and unit price,
 * quantity x unit_price must equal total_price within rounding. A failing
 * line can coexist with passing receipt-level math (e.g. OCR swapped a
 * digit in unit price but read the line total right); such lines are
 * excluded from price analytics until corrected (D12/7.1).
 */
export function findLineMathFailures(
  lines: Array<{
    lineNo: number;
    quantity: number | null;
    unitPriceCents: number | null;
    totalPriceCents: number;
    isDiscount: boolean;
  }>,
): number[] {
  const failures: number[] = [];
  for (const line of lines) {
    if (line.isDiscount) continue;
    // A zero-quantity line is not a real purchased line; reject it rather than
    // letting `0 x unitPrice = 0` pass as valid (it would otherwise reach price
    // analytics as a $0 unit).
    if (line.quantity === 0) {
      failures.push(line.lineNo);
      continue;
    }
    if (line.quantity === null || line.unitPriceCents === null) continue;
    const expected = line.quantity * line.unitPriceCents;
    if (
      Math.abs(expected - Math.abs(line.totalPriceCents)) >
      LINE_MATH_TOLERANCE_CENTS + 0.5 // half-cent for fractional-qty rounding
    ) {
      failures.push(line.lineNo);
    }
  }
  return failures;
}

/** Date sanity (plan 7.1 step 4): not missing, within the last 10 years,
 * not beyond tomorrow. `now` injectable for tests. */
export function isReceiptDateSane(
  receiptDate: string | null,
  now: Date = new Date(),
): boolean {
  if (!receiptDate) return false;
  const parsed = new Date(`${receiptDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (parsed > tomorrow) return false;
  const tenYearsAgo = new Date(now);
  tenYearsAgo.setUTCFullYear(
    tenYearsAgo.getUTCFullYear() - DATE_SANITY_PAST_YEARS,
  );
  return parsed >= tenYearsAgo;
}

/**
 * Full validation verdict for a parse result.
 *
 * Every check here except the brand one is arithmetic: a confidently wrong
 * PRODUCT reconciles perfectly, which is how a hallucinated name used to
 * auto-file. `assessBrandConsistency` is the first check on what the lines say
 * they ARE, and it uses only what the receipt prints about itself (S4, D5 tier
 * A). Only its CONTRADICTION tier is enforced here - one printed code read as
 * two brands, which is impossible rather than merely suspicious. Its weaker
 * company-prefix tier is deliberately not consulted: a multi-brand owner
 * (Procter & Gamble prints `BOUNTY` and abbreviates Charmin to `CHRMN`)
 * produces exactly that shape while both lines are CORRECT, and review is not
 * free - it also withholds the receipt from the community price dataset until
 * its owner opens it.
 */
export function validateParseResult(
  parse: ReceiptParseResult,
  now: Date = new Date(),
): ReceiptValidation {
  const receiptLevelOk = reconcileReceiptTotals(parse);
  const lineLevelFailures = findLineMathFailures(parse.lineItems);
  const dateSane = isReceiptDateSane(parse.receiptDate, now);
  const { contradictions: brandContradictionLines } = assessBrandConsistency(
    parse.lineItems,
  );
  return {
    receiptLevelOk,
    lineLevelFailures,
    dateSane,
    brandContradictionLines,
    autoFileEligible:
      receiptLevelOk &&
      dateSane &&
      lineLevelFailures.length === 0 &&
      brandContradictionLines.length === 0 &&
      parse.confidence >= PARSE_CONFIDENCE_THRESHOLD,
  };
}

/** Friendly, user-facing reason stored on the failed row when a scan
 * contained no readable receipt (a blank page, a non-receipt photo). */
export const UNREADABLE_RECEIPT_MESSAGE =
  "We couldn't find any receipt details in this file.";

/**
 * "No receipt here": the model extracted nothing usable - no merchant, no
 * total, no subtotal, and no line items. This is a blank image, a non-receipt
 * photo, or an empty PDF page, NOT a real-but-hard-to-reconcile receipt (which
 * always carries at least a merchant, a total, or one line). Such uploads are
 * failed with a friendly reason (which releases the scan quota) rather than
 * parked as an empty row in the review queue.
 */
export function isUnreadableParse(parse: ReceiptParseResult): boolean {
  return (
    parse.merchant === null &&
    parse.totalCents === null &&
    parse.subtotalCents === null &&
    parse.lineItems.length === 0
  );
}

// ============================================================================
// Fingerprint (post-parse duplicate warning, plan section 5)
// ============================================================================

/**
 * Deterministic duplicate key: hash(merchant_normalized, receipt_date,
 * total). 32 hex chars to fit the varchar(32) column. A fingerprint match
 * means "looks like you already scanned this", surfaced as a warning, never
 * a silent drop (same-merchant same-day same-total CAN be two purchases).
 */
export function computeReceiptFingerprint(
  merchantNormalized: string | null | undefined,
  receiptDate: string | null | undefined,
  totalCents: number | null | undefined,
): string {
  return crypto
    .createHash('md5')
    .update(
      `${(merchantNormalized ?? '').trim().toUpperCase()}|${receiptDate ?? ''}|${totalCents ?? ''}`,
    )
    .digest('hex');
}

/** Taxonomy list rendered for the parse prompt (D9). */
export function taxonomyPromptBlock(): string {
  return PRODUCT_TAXONOMY.join(', ');
}
