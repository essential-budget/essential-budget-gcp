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
 *
 * That rule is about a code as PRINTED on a receipt, read by a model that may
 * have mis-transcribed it. It does NOT govern a GTIN a decoder read off a
 * package barcode, which is a different fact with a different job: it is the
 * KEY of a product record. `toCanonicalGtin` below is the canonical form of
 * that key (barcode identity milestone, slice A.2).
 */

import { z } from 'zod';

/** IFPS assigns loose-produce PLU codes inside this band. */
const PLU_BAND_MIN = 3000;
const PLU_BAND_MAX = 4999;

/** The 5-digit PLU form prefixes the band with one of these. */
const PLU_PREFIXES = new Set(['8', '9']);

/**
 * GTIN lengths a receipt actually prints: UPC-A, EAN-13, GTIN-14.
 *
 * This constant belongs to `isPrintedProductCode` and to its rationale above (a
 * possibly mis-transcribed code a model read off a receipt). The canonical
 * identity key has its own set, `CANONICAL_GTIN_SOURCE_LENGTHS`, deliberately
 * NOT this one: the two contracts happen to accept the same three lengths today
 * for different reasons, and changing one must never move the other.
 */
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

/**
 * The length of the canonical GTIN: every trade item has exactly one 14-digit
 * form, so this is the length a stored identity key always has.
 */
export const CANONICAL_GTIN_LENGTH = 14;

/**
 * The lengths a DECODED GTIN may arrive in for canonicalization: GTIN-12
 * (UPC-A), GTIN-13 (EAN-13) and GTIN-14. Its own set, never shared with the
 * printed-code rule above.
 *
 * WHY 8 IS NOT HERE, and why this is a separate constant rather than a reuse.
 * A decoder that reports 8 digits read one of two different things, and the
 * digits alone cannot say which:
 *
 *   - a UPC-E, which is a COMPRESSED UPC-A. Its 14-digit form is reached by
 *     EXPANDING it back to its 12 digits (a rearrangement driven by the last
 *     digit of the compressed form) and then right-aligning. Zero-padding a
 *     UPC-E instead produces a key that is not that trade item's GTIN-14 at
 *     all - the exact split into two records that the canonical form exists to
 *     prevent;
 *   - a GTIN-8 (EAN-8), a retail GTIN in its own right, whose canonical form
 *     IS the zero-padded one.
 *
 * Since the two need opposite treatment and are told apart only by the
 * SYMBOLOGY the decoder reports, this function - which takes digits and nothing
 * else - refuses 8 digits rather than guess. The decoder layer (slices B.1 and
 * B.2) holds that symbology and is where the expansion belongs: it expands a
 * `upc_e` result to its UPC-A form BEFORE calling this, and a bare `ean_8`
 * read produces no product record in this milestone (US retail packages carry
 * UPC-A or UPC-E; see the run state's D10).
 *
 * Sharing `GTIN_LENGTHS` would have made a one-line edit on either side move
 * both rules at once: adding 8 there - which looks right from the printed-code
 * side the moment EAN-8 is supported - would have silently zero-padded every
 * UPC-E here.
 */
const CANONICAL_GTIN_SOURCE_LENGTHS = new Set([12, 13, 14]);

/**
 * The canonical, STORED form of a decoded GTIN: the same digits, right-aligned
 * into 14, or null for anything that is not a retail GTIN.
 *
 * WHY THIS EXISTS. GTIN-12, GTIN-13 and GTIN-14 are three representations of
 * ONE identifier, not three identifiers. The UPC-A `040822346139` printed on a
 * can, its EAN-13 form `0040822346139` and its GTIN-14 form `00040822346139`
 * are the same trade item, and GS1 defines the 14-digit right-aligned form as
 * the one every representation shares. Decoders disagree about which of them to
 * report - a US UPC-A comes back as 12 digits from one implementation and as
 * its zero-prefixed 13-digit EAN-13 form from another, and this app ships two
 * decoder implementations (WebAssembly and the browser-native API, slices B.1
 * and B.2), so both forms occur inside one account. Storing them as written
 * would split one product's name, size and photo across up to three records,
 * pair a merchant abbreviation with whichever form happened to be scanned
 * first, and make a lookup by one form miss a record held under another. So
 * every write path canonicalizes here first, and
 * `receipt_product_records.gtin` accepts 14 digits and nothing else (migration
 * 136) - an unpadded value fails loudly instead of quietly becoming a second
 * record for a product already known.
 *
 * The padding is LOSSLESS, which is why it is safe where D1's "no repair" rule
 * applies to printed codes. Leading zeros carry no information in a GTIN, and
 * the check digit is defined over the right-aligned 14-digit form, so padding
 * never changes it. It also never merges packaging levels: a case pack's
 * GTIN-14 carries a non-zero indicator digit in position 1 (`10040822346136`),
 * which padding cannot produce, so a case and its consumer unit stay the two
 * distinct trade items they are.
 *
 * Not to be confused with `toGtin13` in the backend's identity service, which
 * right-aligns into 13 to group codes by GS1 company prefix and DROPS a
 * GTIN-14's indicator digit. That is a comparison key for brand siblings and is
 * never stored; this is the identity key and is.
 *
 * An 8-digit read (UPC-E, EAN-8) returns null here on purpose, because the
 * right canonical form depends on which of the two it is and this function sees
 * only digits: see `CANONICAL_GTIN_SOURCE_LENGTHS` for the rule and where the
 * expansion belongs.
 *
 * Shape only, in the same division this module already keeps with the database:
 * check-digit validation arrives with slice A.4, so a canonical form is not by
 * itself a claim that the digits are right.
 */
export function toCanonicalGtin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const digits = value.trim();
  if (!CANONICAL_GTIN_SOURCE_LENGTHS.has(digits.length)) return null;
  if (!/^\d+$/.test(digits)) return null;
  if (/^0+$/.test(digits)) return null;
  return digits.padStart(CANONICAL_GTIN_LENGTH, '0');
}

/**
 * The check digit of a GTIN, computed over `payload` (every digit EXCEPT the
 * check digit itself). Returns null when `payload` is not a digit run short
 * enough to be one.
 *
 * The rule, from GS1 (see `docs/plans/2026-08-12-gtin-ground-truth.md`
 * section 4): sum the payload digits with weights alternating 3 and 1 applied
 * FROM THE RIGHT, then take whatever brings that sum up to a multiple of ten.
 * Because the weights are positional from the right, the computation is
 * identical for a GTIN-12, a GTIN-13 and a GTIN-14 of the same trade item -
 * which is the same fact `toCanonicalGtin` relies on when it calls left
 * padding lossless.
 *
 * Exported rather than kept private because a Walmart line prints a UPC-A with
 * the check digit omitted, so the scan-to-line match (slice B.4) has to DERIVE
 * one. Deriving it there from a second copy of this loop is exactly the
 * duplication that lets one of the two definitions drift.
 */
export function computeGtinCheckDigit(payload: string): number | null {
  if (!/^\d+$/.test(payload)) return null;
  if (payload.length >= CANONICAL_GTIN_LENGTH) return null;
  let sum = 0;
  for (let i = 0; i < payload.length; i += 1) {
    const digit = Number(payload[payload.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * True when `value` is a retail GTIN whose final digit checks out (R6, B1).
 *
 * WHAT THIS BUYS, AND WHAT IT DOES NOT. A GTIN is the KEY of a product record:
 * a wrong one is not a missing record, it is somebody else's product wearing
 * this one's name, size and photograph, and nothing downstream can notice.
 * The check digit is the only defence the number carries: it catches every
 * single-digit error and most transpositions. It says nothing about whether
 * the package was the one on the receipt line - that is the front-of-package
 * check's job (B11) - and it cannot catch a transposition of two adjacent
 * digits that differ by exactly five, because swapping those changes the
 * weighted sum by a multiple of ten. That blind spot is inherent to mod-10
 * with 3/1 weights, it is why the unit test NAMES its transposed example
 * instead of generating one, and it is why B1 says a decoder-read GTIN is
 * verified rather than trusted.
 *
 * Accepts the same lengths `toCanonicalGtin` does (12, 13, 14) in either their
 * as-decoded or canonical form, because padding does not change the check
 * digit. An 8-digit read is refused here for the same reason it is refused
 * there: only the symbology says whether it expands or pads, and validating
 * the wrong expansion would confirm a key that is not this trade item's.
 *
 * This is deliberately NOT applied to `isPrintedProductCode`. That contract
 * governs a code a MODEL transcribed off a receipt, where a PLU has no check
 * digit at all and a single mis-read character must yield no code rather than
 * a repaired one; this one governs a code a DECODER read off a barcode, where
 * the digits either check out or were not that barcode.
 */
export function isGtinCheckDigitValid(value: unknown): boolean {
  const canonical = toCanonicalGtin(value);
  if (canonical === null) return false;
  const expected = computeGtinCheckDigit(canonical.slice(0, -1));
  return expected !== null && String(expected) === canonical.at(-1);
}

/**
 * The canonical 14-digit form of a decoder-read GTIN, or null unless the digits
 * are BOTH a retail GTIN in shape and self-consistent in their check digit.
 *
 * This is the one call a write path makes: `toCanonicalGtin` alone answers
 * "what would this be stored as", which is a question about shape, and R6
 * requires the stronger claim before a product record is keyed on the answer.
 */
export function toVerifiedGtin(value: unknown): string | null {
  const canonical = toCanonicalGtin(value);
  return canonical !== null && isGtinCheckDigitValid(canonical)
    ? canonical
    : null;
}

export const CANONICAL_GTIN_MESSAGE =
  'Not a canonical GTIN: expected the 14-digit right-aligned form (run toCanonicalGtin first)';

export const GTIN_CHECK_DIGIT_MESSAGE =
  'GTIN check digit does not match: these digits are not the barcode that was scanned';

/**
 * The field-level contract for a stored product-record key: the canonical
 * 14-digit form AND a check digit that holds.
 *
 * It refuses an UNCANONICALIZED value rather than padding one, so the schema
 * says exactly what `receipt_product_records.gtin` says (`CHECK (gtin ~
 * '^[0-9]{14}$')`, migration 136). Padding belongs to `toCanonicalGtin` at the
 * point of decoding, where the symbology is still in hand; a schema that
 * quietly padded would let a caller skip that step and would put the one
 * canonicalization in two places.
 *
 * The two failures are reported separately because they mean different things
 * to whoever has to act on them: a shape failure is a caller that skipped
 * canonicalization, a check-digit failure is digits that were never this
 * barcode.
 */
export const canonicalGtinSchema = z.string().superRefine((value, ctx) => {
  if (toCanonicalGtin(value) !== value) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: CANONICAL_GTIN_MESSAGE,
    });
    return;
  }
  if (!isGtinCheckDigitValid(value)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: GTIN_CHECK_DIGIT_MESSAGE,
    });
  }
});
