/**
 * What counts as the product code printed on a receipt line (scan accuracy D1).
 *
 * The code is IDENTITY, not decoration: it is how a line is recognised when the
 * printed abbreviation is unreadable ("SBR 8OZ PN"), and the per-budget name
 * memory is keyed on it. A junk code is therefore worse than no code, so the
 * shape is CHECKED on every write path instead of being trusted from the model
 * or from a client. Accepted, and nothing else:
 *
 *   - a loose-produce PLU: 4 digits inside the IFPS 3000-4999 band, or its
 *     5-digit form (an 8 or 9 prefix in front of that same band, e.g. 94011 for
 *     organic bananas);
 *   - a retail GTIN as printed: 12 digits (UPC-A), 13 (EAN-13) or 14 (GTIN-14).
 *
 * Everything else stores nothing rather than something plausible: a price
 * (1499 for $14.99), a phone number, a date (08092026), a register or store
 * number, and an OCR fragment all fail on length
 * or on the PLU band. EAN-8 is deliberately NOT accepted: at 8 digits a printed
 * date or time is indistinguishable from a code, and a US register prints the
 * full UPC-A (the app is US-only).
 *
 * One overlap a length rule cannot resolve: a 4-digit PLU and a price between
 * $30.00 and $49.99 are the same four digits. That is what the optional
 * `prices` argument closes. The likeliest model slip is copying the line's own
 * price into the code field, so a code equal to this line's total or unit price
 * is rejected. Callers that hold the line's money always pass it.
 *
 * No checksum validation and no zero padding (D1): a mis-transcribed digit
 * yields no code, never a repaired one.
 */

import { z } from 'zod';

/** IFPS assigns loose-produce PLU codes inside this band. */
const PLU_BAND_MIN = 3000;
const PLU_BAND_MAX = 4999;

/** The 5-digit PLU form prefixes the band with one of these. */
const PLU_PREFIXES = new Set(['8', '9']);

/** GTIN lengths a receipt actually prints: UPC-A, EAN-13, GTIN-14. */
const GTIN_LENGTHS = new Set([12, 13, 14]);

/** The line's own money, in integer cents, when the caller has it. */
export interface ReceiptLinePrices {
  totalCents?: number | null;
  unitCents?: number | null;
}

function isPluBand(fourDigits: string): boolean {
  const value = Number(fourDigits);
  return value >= PLU_BAND_MIN && value <= PLU_BAND_MAX;
}

function isPluCode(digits: string): boolean {
  if (digits.length === 4) return isPluBand(digits);
  if (digits.length === 5) {
    return PLU_PREFIXES.has(digits[0]!) && isPluBand(digits.slice(1));
  }
  return false;
}

function equalsCents(
  digits: string,
  cents: number | null | undefined,
): boolean {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return false;
  // A printed code may carry leading zeros; a cents amount never does.
  return digits.replace(/^0+/, '') === String(Math.abs(Math.trunc(cents)));
}

/**
 * True when `value` is a product code a receipt can actually print.
 *
 * Pass `prices` (the line's own total/unit cents) wherever they are available,
 * so a price copied into the code field cannot pass as a 4-digit PLU.
 */
export function isPrintedProductCode(
  value: unknown,
  prices?: ReceiptLinePrices,
): value is string {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return false;
  const shaped = GTIN_LENGTHS.has(value.length)
    ? !/^0+$/.test(value)
    : isPluCode(value);
  if (!shaped) return false;
  if (!prices) return true;
  return (
    !equalsCents(value, prices.totalCents) &&
    !equalsCents(value, prices.unitCents)
  );
}

export const PRODUCT_CODE_MESSAGE =
  'Not a printed product code: expected a 4-5 digit produce PLU or a 12-14 digit UPC/EAN/GTIN';

/**
 * The field-level contract. Every schema that carries a line's product code
 * uses THIS, so the shape cannot be enforced on one write path and skipped on
 * another (which is exactly how an editor save or a hand-edited backup used to
 * store arbitrary text in the column).
 */
export const printedProductCodeSchema = z
  .string()
  .refine((value) => isPrintedProductCode(value), {
    message: PRODUCT_CODE_MESSAGE,
  });

/**
 * The line-level half of the contract: the code must not be this line's own
 * price. Attach with `.superRefine(refineReceiptLineProductCode)` on any line
 * schema that carries `tot`/`unitPrice` next to `upc`.
 */
export function refineReceiptLineProductCode(
  line: {
    upc?: string | null;
    tot?: number | null;
    unitPrice?: number | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (line.upc === undefined || line.upc === null) return;
  if (
    isPrintedProductCode(line.upc, {
      totalCents: line.tot,
      unitCents: line.unitPrice,
    })
  ) {
    return;
  }
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['upc'],
    message: PRODUCT_CODE_MESSAGE,
  });
}
