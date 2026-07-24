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
import { PRODUCT_TAXONOMY } from '@my-eb-app/shared';

// ============================================================================
// Parse output schema
// ============================================================================

export const receiptParseLineSchema = z.object({
  lineNo: z.number().int().min(1),
  rawText: z.string().min(1).max(200),
  name: z.string().max(200).nullable(),
  brand: z.string().max(100).nullable(),
  canonicalProduct: z.string().max(60).nullable(),
  quantity: z.number().nullable(),
  unit: z.string().max(20).nullable(),
  unitPriceCents: z.number().int().nullable(),
  totalPriceCents: z.number().int(),
  isDiscount: z.boolean(),
  taxabilityCode: z.enum(['T', 'F']).nullable(), // printed code; null when not printed (D12)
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

/** Full validation verdict for a parse result. */
export function validateParseResult(
  parse: ReceiptParseResult,
  now: Date = new Date(),
): ReceiptValidation {
  const receiptLevelOk = reconcileReceiptTotals(parse);
  const lineLevelFailures = findLineMathFailures(parse.lineItems);
  const dateSane = isReceiptDateSane(parse.receiptDate, now);
  return {
    receiptLevelOk,
    lineLevelFailures,
    dateSane,
    autoFileEligible:
      receiptLevelOk &&
      dateSane &&
      lineLevelFailures.length === 0 &&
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
