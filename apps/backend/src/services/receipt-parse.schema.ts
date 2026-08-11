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
import { assessBrandConsistency } from './receipt-product-identity';
import { printedQuantitySupports } from './receipt-line-quantity';

// ============================================================================
// Parse output schema
// ============================================================================

export const receiptParseLineSchema = z.object({
  lineNo: z.number().int().min(1),
  rawText: z.string().min(1).max(200),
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
 * The tax code printed AFTER the line's price, which is the only mark on the
 * line that describes taxability (D-072).
 *
 * A grocery line can print two independent marks, and they mean different
 * things: `SBR 8OZ PN  040822346130 F  2.97 N` carries a food / SNAP
 * eligibility flag (`F`) BEFORE the price and the tax code (`N`) after it.
 * Reading the first one records food eligibility as taxability, which happens
 * to agree only in a state that does not tax groceries. Anchoring at the end of
 * the line is what separates them, so this pattern deliberately requires the
 * price, then a SINGLE letter, then the end of the line - `2.99 EA` and a pack
 * size such as `KLX FCL TISS 4X` are not tax codes and must not read as one.
 */
const PRINTED_TAX_CODE = /\d[.,]\d{2}\s*([A-Za-z])\s*$/;

/**
 * What a printed tax code means, for the notations this app has actually
 * observed: the classic `T`/`F` pair and Walmart's `X`/`N`/`O` (D-072).
 *
 * Deliberately NOT exhaustive. `A`/`B` and similar letters denote a tax RATE
 * class on some registers, where the letter says which rate applied rather than
 * whether tax applied at all, so they are left unrecognized: an unknown mark is
 * no evidence, and no evidence is better than a guess about a field the user's
 * tax report reads.
 */
const PRINTED_TAX_CODE_MEANING: Record<string, boolean> = {
  T: true,
  X: true,
  F: false,
  N: false,
  O: false,
};

/**
 * Taxability as the LINE prints it, or null when the line prints no tax code
 * after its price or prints one this app does not recognize.
 *
 * This is a deterministic reading of `rawText` (transcribed exactly as
 * printed), used only to check the model's answer - never to supply one. See
 * `normalizeParseLineOutput`.
 */
export function readPrintedTaxability(rawText: unknown): boolean | null {
  if (typeof rawText !== 'string') return null;
  const match = PRINTED_TAX_CODE.exec(rawText);
  if (!match) return null;
  return PRINTED_TAX_CODE_MEANING[match[1]!.toUpperCase()] ?? null;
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
 * Normalize one raw line item in place: the printed code becomes digits-only
 * (or null), a code the model leaked into the display name is removed, a
 * taxability the printed line contradicts is withdrawn, a shopping category
 * claimed for a line the parse never identified is withdrawn, and so is a pack
 * count nothing on the line supports.
 */
function normalizeParseLineOutput(line: Record<string, unknown>): void {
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
  if (typeof line['name'] !== 'string') {
    line['canonicalProduct'] = null;
  }
  // Refuse to keep a pack count the line never stated (D7). `unit` goes with
  // it: it is the unit OF that count, so leaving `ct` or `rolls` behind would
  // let `priceReceiptLine` build a per-unit rate on a count that has just been
  // judged unsupported - the same wrong number, one field over. With both null
  // the line prices per PACKAGE, which is all the receipt actually said.
  if (isUnsupportedPackCount(line)) {
    line['quantity'] = null;
    line['unit'] = null;
  }
  // The model INTERPRETS the printed tax code (there is no fixed notation to
  // transcribe), so the one thing that can be checked deterministically is
  // whether its answer contradicts the mark the line prints after its price.
  // The failure this catches is D-072's: reading the food/SNAP flag instead of
  // the tax code, which in a state that taxes groceries records every food line
  // with the wrong taxability and feeds it to the user's tax report.
  //
  // A contradiction withdraws the value rather than replacing it. Which side is
  // right cannot be established here - the notation table is not exhaustive and
  // the model may have read a mark this code cannot see - and a null is an
  // honest "unknown" that the tax allocation already handles, while an
  // overwrite would be a confident value with nothing behind it.
  const printed = readPrintedTaxability(line['rawText']);
  const claimed = line['isTaxable'];
  if (printed !== null && typeof claimed === 'boolean' && claimed !== printed) {
    line['isTaxable'] = null;
  }
}

/**
 * Repair recoverable model slips in a raw parse response before validation.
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
 * Per line it also normalizes the printed product code to digits (D1), removes
 * a code the model leaked into the display name, withdraws a taxability the
 * printed line contradicts (D-072), withdraws a shopping category claimed for a
 * line that was never identified (D6/D-073), and withdraws a pack count nothing
 * on the line supports (D7). This is the ONE seam where a raw parse response is
 * repaired, so the eval harness runs it too
 * (`scripts/lib/live-receipt-parse.ts`) and measures what users actually get.
 */
export function normalizeReceiptParseOutput(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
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
    for (const line of lineItems) {
      if (line !== null && typeof line === 'object' && !Array.isArray(line)) {
        normalizeParseLineOutput(line as Record<string, unknown>);
      }
    }
  }
  return value;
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
