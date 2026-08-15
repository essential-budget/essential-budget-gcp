import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  isPrintedProductCode,
  printedProductCodeSchema,
  refineReceiptLineProductCode,
  toCanonicalGtin,
  CANONICAL_GTIN_LENGTH,
  computeGtinCheckDigit,
  isGtinCheckDigitValid,
  toVerifiedGtin,
  canonicalGtinSchema,
  CANONICAL_GTIN_MESSAGE,
  GTIN_CHECK_DIGIT_MESSAGE,
} from './receiptProductCode';

/**
 * The product code is identity: the per-budget name memory is keyed on it, so
 * a plausible-looking value that is not a real printed code is worse than no
 * value at all. These are the runs a receipt line actually offers, and the ones
 * that keep being mistaken for a code.
 */
describe('isPrintedProductCode', () => {
  it('accepts the codes a receipt prints', () => {
    expect(isPrintedProductCode('4011')).toBe(true); // bananas PLU
    expect(isPrintedProductCode('94011')).toBe(true); // organic (9 prefix)
    expect(isPrintedProductCode('84011')).toBe(true); // 8 prefix
    expect(isPrintedProductCode('040822346130')).toBe(true); // UPC-A
    expect(isPrintedProductCode('0194346066780')).toBe(true); // EAN-13
    expect(isPrintedProductCode('00194346066780')).toBe(true); // GTIN-14
  });

  it('rejects a price, a phone number, a date and an OCR fragment', () => {
    // Every one of these is a digit run of 4-14 characters, which is all the
    // old length-only rule asked for.
    expect(isPrintedProductCode('1499')).toBe(false); // 14.99
    expect(isPrintedProductCode('1299')).toBe(false); // $12.99
    expect(isPrintedProductCode('3035550134')).toBe(false); // 303-555-0134
    expect(isPrintedProductCode('08092026')).toBe(false); // 08/09/2026
    expect(isPrintedProductCode('2349')).toBe(false); // 2 @ 3.49
    expect(isPrintedProductCode('1234')).toBe(false); // XXXX1234
    expect(isPrintedProductCode('123456')).toBe(false); // store number
    expect(isPrintedProductCode('12345678901')).toBe(false); // 11: no standard
  });

  it('holds the PLU band edges', () => {
    expect(isPrintedProductCode('2999')).toBe(false);
    expect(isPrintedProductCode('3000')).toBe(true);
    expect(isPrintedProductCode('4999')).toBe(true);
    expect(isPrintedProductCode('5000')).toBe(false);
    // The 5-digit form is the band behind an 8 or a 9, nothing else.
    expect(isPrintedProductCode('93000')).toBe(true);
    expect(isPrintedProductCode('94999')).toBe(true);
    expect(isPrintedProductCode('92999')).toBe(false);
    expect(isPrintedProductCode('74011')).toBe(false);
    expect(isPrintedProductCode('04011')).toBe(false);
  });

  it('rejects anything that is not a bare digit run', () => {
    expect(isPrintedProductCode('')).toBe(false);
    expect(isPrintedProductCode('not-a-code')).toBe(false);
    expect(isPrintedProductCode('040822346130 ')).toBe(false);
    expect(isPrintedProductCode('0 40822 34613 0')).toBe(false);
    expect(isPrintedProductCode('000000000000')).toBe(false); // all-zero GTIN
    expect(isPrintedProductCode(4011)).toBe(false);
    expect(isPrintedProductCode(null)).toBe(false);
    expect(isPrintedProductCode(undefined)).toBe(false);
  });

  it('rejects the line price copied into the code field', () => {
    // $34.99 is inside the 4-digit PLU band, so only the line's own money can
    // tell the two apart. This is the likeliest model slip: the prompt asks for
    // a code on every line, and the price is right there.
    expect(isPrintedProductCode('3499')).toBe(true);
    expect(isPrintedProductCode('3499', { totalCents: 3499 })).toBe(false);
    expect(isPrintedProductCode('3499', { unitCents: 3499 })).toBe(false);
    expect(isPrintedProductCode('03499', { totalCents: 3499 })).toBe(false);
    // A discount line stores its money unsigned; a negative one still matches.
    expect(isPrintedProductCode('3499', { totalCents: -3499 })).toBe(false);
    // A real code that merely shares a receipt with a price is untouched.
    expect(isPrintedProductCode('4011', { totalCents: 3499 })).toBe(true);
    expect(
      isPrintedProductCode('040822346130', { totalCents: 348, unitCents: 348 }),
    ).toBe(true);
    expect(
      isPrintedProductCode('4011', { totalCents: null, unitCents: undefined }),
    ).toBe(true);
    expect(isPrintedProductCode('4011', { totalCents: Number.NaN })).toBe(true);
  });
});

describe('printedProductCodeSchema', () => {
  it('accepts a printed code and rejects text, an empty string and a price', () => {
    expect(printedProductCodeSchema.safeParse('040822346130').success).toBe(
      true,
    );
    expect(printedProductCodeSchema.safeParse('not-a-code').success).toBe(
      false,
    );
    expect(printedProductCodeSchema.safeParse('').success).toBe(false);
    expect(printedProductCodeSchema.safeParse('1499').success).toBe(false);
  });
});

describe('refineReceiptLineProductCode', () => {
  const lineSchema = z
    .object({
      upc: printedProductCodeSchema.optional(),
      tot: z.number().int(),
      unitPrice: z.number().int().optional(),
    })
    .superRefine(refineReceiptLineProductCode);

  it('lets a line with no code, and a line with a real one, through', () => {
    expect(lineSchema.safeParse({ tot: 348 }).success).toBe(true);
    expect(lineSchema.safeParse({ upc: '4011', tot: 134 }).success).toBe(true);
  });

  it('rejects a code that is this line total or unit price, and says which field', () => {
    const bad = lineSchema.safeParse({ upc: '3499', tot: 3499 });
    expect(bad.success).toBe(false);
    if (!bad.success) expect(bad.error.issues[0]?.path).toEqual(['upc']);
    expect(
      lineSchema.safeParse({ upc: '3499', tot: 700, unitPrice: 3499 }).success,
    ).toBe(false);
    // Same digits, different line: nothing to object to.
    expect(lineSchema.safeParse({ upc: '3499', tot: 700 }).success).toBe(true);
  });

  it('ignores a null code (the refinement never invents an issue)', () => {
    const nullable = z
      .object({ upc: z.string().nullable(), tot: z.number() })
      .superRefine(refineReceiptLineProductCode);
    expect(nullable.safeParse({ upc: null, tot: 348 }).success).toBe(true);
  });
});

describe('toCanonicalGtin', () => {
  it('collapses the three representations of one trade item onto one key', () => {
    // Sabra Roasted Pine Nut Hummus, 8 oz. A US register prints the UPC-A; one
    // decoder reports that, another reports the EAN-13 form, and a case-marking
    // scanner the GTIN-14. All three are the SAME can, so all three must key
    // the same product record - this is the whole reason the function exists.
    const forms = ['040822346139', '0040822346139', '00040822346139'];
    const keys = forms.map((form) => toCanonicalGtin(form));
    expect(keys).toEqual([
      '00040822346139',
      '00040822346139',
      '00040822346139',
    ]);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toHaveLength(CANONICAL_GTIN_LENGTH);
  });

  it('keeps a case pack distinct from its consumer unit', () => {
    // A GTIN-14 whose indicator digit is not zero is a DIFFERENT trade item (a
    // case of the item, with its own check digit). Padding can never produce a
    // non-zero indicator, so the two never collide - if they did, a case price
    // and a can price would average together.
    expect(toCanonicalGtin('10040822346136')).toBe('10040822346136');
    expect(toCanonicalGtin('10040822346136')).not.toBe(
      toCanonicalGtin('040822346130'),
    );
  });

  it('is idempotent, so a re-canonicalized key is the same key', () => {
    const once = toCanonicalGtin('040822346130')!;
    expect(toCanonicalGtin(once)).toBe(once);
  });

  it('refuses anything that is not a retail GTIN', () => {
    // A produce PLU is a store's commodity lookup with no package behind it,
    // and padding one to 14 digits would invent a trade item that does not
    // exist. The rest are what a mis-read or a wrong field produces.
    for (const value of [
      '4011', // a PLU, valid in a printed-code column and not here
      '94011', // its five-digit organic form
      '04082234613', // eleven digits
      '040822346130555', // fifteen
      '04082234613O', // an OCR letter O
      '000000000000', // an all-zero decoder artefact
      '',
      '   ',
      null,
      undefined,
      12,
      ['040822346130'],
    ]) {
      expect(toCanonicalGtin(value)).toBeNull();
    }
  });

  it('refuses an 8-digit read, which digits alone cannot canonicalize', () => {
    // A decoder reporting 8 digits read a UPC-E (a COMPRESSED UPC-A) or a
    // GTIN-8 (a retail GTIN in its own right), and the two need opposite
    // treatment: the first must be EXPANDED to its 12-digit UPC-A, the second
    // zero-padded. Only the symbology says which, and this function sees only
    // digits - so it returns null instead of guessing, and the decoder layer
    // (slices B.1 and B.2, which hold the symbology) expands before calling.
    expect(toCanonicalGtin('01234565')).toBeNull(); // UPC-E
    expect(toCanonicalGtin('96385074')).toBeNull(); // EAN-8
    expect(toCanonicalGtin('0123456')).toBeNull(); // 7, neither
    expect(toCanonicalGtin('012345650')).toBeNull(); // 9, neither

    // WHY THAT MATTERS, and what a padded 8-digit key would actually be worth.
    // UPC-E `01234565` expands to UPC-A `012345000065` (the trailing 6 puts the
    // compressed digits back as `012345` + `0000` + `6`), whose canonical key
    // is below. Zero-padding the compressed form instead produces a DIFFERENT
    // key for the same can - one record for the scan that reported 8 digits and
    // another for the scan that reported 12, which is precisely the split the
    // canonical form exists to prevent.
    expect(toCanonicalGtin('012345000065')).toBe('00012345000065');
    expect('01234565'.padStart(CANONICAL_GTIN_LENGTH, '0')).not.toBe(
      toCanonicalGtin('012345000065'),
    );
  });

  it("has its own length rule, not the printed-code contract's", () => {
    // The printed-code rule refuses 8 digits because a printed date or time is
    // indistinguishable from a code at that length; this one refuses them
    // because the canonical form depends on a symbology it cannot see. Same
    // lengths today, different reasons, separate constants - so widening one
    // contract can never silently widen the other. These two assertions are
    // what a shared constant would have made impossible to state.
    expect(isPrintedProductCode('08092026')).toBe(false); // a date, not a code
    expect(toCanonicalGtin('08092026')).toBeNull(); // and never a key
    // A PLU is a printed code and is NOT a trade item, which is the other
    // direction the two contracts differ in.
    expect(isPrintedProductCode('4011')).toBe(true);
    expect(toCanonicalGtin('4011')).toBeNull();
  });

  it('tolerates surrounding whitespace, never inner characters', () => {
    expect(toCanonicalGtin('  040822346130 ')).toBe('00040822346130');
    expect(toCanonicalGtin('0408 22346130')).toBeNull();
  });
});

describe('the canonical set is SEPARATE from the printed-code set (D10)', () => {
  // The two sets are equal today, so every assertion about VALUES holds whether
  // they are separate constants or one shared constant. An earlier test claimed
  // to protect the separation and could not: the regression D10 exists to
  // prevent is adding 8 to the printed-code set, which under a shared constant
  // would silently start zero-padding every UPC-E into a wrong key.
  //
  // So assert the property that actually differs: a length the PRINTED code
  // contract accepts is not automatically a length the canonical key accepts.
  it('a printed code may be a length the canonical key refuses', () => {
    // A produce PLU is a legitimate printed code and must never become a GTIN.
    expect(isPrintedProductCode('4011')).toBe(true);
    expect(toCanonicalGtin('4011')).toBeNull();
  });

  it('an 8-digit read is refused by the canonical key however it arrives', () => {
    // The UPC-E / GTIN-8 ambiguity: only the symbology tells them apart, and
    // this layer does not have it. If a future change teaches the printed-code
    // contract about 8 digits, this must still hold.
    expect(toCanonicalGtin('08092026')).toBeNull();
    expect(toCanonicalGtin('01234565')).toBeNull();
  });
});

/**
 * THE CHECK DIGIT (barcode identity milestone A.4; R6, B1).
 *
 * WHY THE EXAMPLES BELOW ARE NAMED CONSTANTS AND NOT GENERATED. The obvious
 * property - "a GTIN with two digits transposed is rejected" - is FALSE, and a
 * test asserting it would fail a CORRECT implementation. Mod-10 with weights
 * alternating 3 and 1 misses an adjacent transposition of two digits differing
 * by exactly five: swapping them changes the weighted sum by 2 x (a - b), which
 * for a difference of five is a multiple of ten, so the check digit is
 * unchanged. `UNDETECTED_TRANSPOSITION` below is exactly that case and it
 * PASSES, deliberately, as it must.
 *
 * So the pair is chosen and named: one real GTIN, and one transposition of it
 * that the algorithm does detect. Generating a random swap would make this test
 * fail on roughly the swaps that differ by five - intermittently, and in a way
 * that invites "fixing" the validator to satisfy an impossible claim.
 *
 * Note that the hummus code used elsewhere in this file is a SHAPE fixture and
 * does not check out as a GTIN. That is the division of labour, not an
 * oversight: `toCanonicalGtin` answers what a value would be STORED as and is
 * tested with shapes, while these functions answer whether the digits were
 * ever that barcode.
 */

/**
 * A real, check-digit-valid GTIN-12: the example the committed ground truth
 * uses (`docs/plans/2026-08-12-gtin-ground-truth.md` section 2), under GS1
 * company prefix 049000.
 */
const VALID_GTIN_12 = '049000028911';

/**
 * The same digits with the adjacent pair `2` `8` (positions 8 and 9) swapped.
 * They differ by six, so the weighted sum moves by twelve and the check digit
 * no longer holds: this transposition IS detected. This is the R6 example.
 */
const DETECTED_TRANSPOSITION = '049000082911';

/**
 * The same digits with the adjacent pair `4` `9` (positions 2 and 3) swapped.
 * They differ by FIVE, so the weighted sum moves by ten and the check digit is
 * unchanged: this transposition is NOT detected, by the standard's own
 * arithmetic. It is asserted as PASSING to pin the limit of the guarantee, and
 * it is the reason the detected example above had to be named rather than
 * generated.
 */
const UNDETECTED_TRANSPOSITION = '094000028911';

describe('computeGtinCheckDigit', () => {
  it('reproduces the printed check digit of a real GTIN, in all three lengths', () => {
    // The weights run from the RIGHT, so left padding cannot change the
    // answer - which is the arithmetic behind `toCanonicalGtin` calling its
    // padding lossless.
    expect(computeGtinCheckDigit('04900002891')).toBe(1);
    expect(computeGtinCheckDigit('004900002891')).toBe(1);
    expect(computeGtinCheckDigit('0004900002891')).toBe(1);
  });

  it('refuses anything that is not a payload short enough to have one', () => {
    expect(computeGtinCheckDigit('')).toBeNull();
    expect(computeGtinCheckDigit('04900002891O')).toBeNull(); // an OCR letter O
    expect(computeGtinCheckDigit('0490000289 1')).toBeNull();
    // 14 digits is a whole GTIN, not a payload: computing over it would
    // silently answer a different question than the caller asked.
    expect(computeGtinCheckDigit('00049000028911')).toBeNull();
  });
});

describe('isGtinCheckDigitValid', () => {
  it('accepts the named GTIN in every representation of it', () => {
    expect(isGtinCheckDigitValid(VALID_GTIN_12)).toBe(true);
    expect(isGtinCheckDigitValid('0049000028911')).toBe(true); // EAN-13 form
    expect(isGtinCheckDigitValid('00049000028911')).toBe(true); // GTIN-14 form
    // A case pack is its own trade item with its own check digit, and it
    // validates on its own digits rather than on its base item's.
    expect(isGtinCheckDigitValid('10049000028918')).toBe(true);
    expect(isGtinCheckDigitValid('10049000028911')).toBe(false);
  });

  it('REJECTS the named transposition (R6)', () => {
    expect(isGtinCheckDigitValid(DETECTED_TRANSPOSITION)).toBe(false);
    // ... and it is genuinely a transposition of the accepted one: same
    // multiset of digits, two adjacent positions exchanged.
    expect([...DETECTED_TRANSPOSITION].sort()).toEqual(
      [...VALID_GTIN_12].sort(),
    );
  });

  it('detects every single-digit error, which IS a property and not an example', () => {
    // Unlike transposition, single-digit substitution is caught in every
    // position by every mod-10 3/1 scheme, so this one can be exhaustive.
    for (let position = 0; position < VALID_GTIN_12.length; position += 1) {
      for (const digit of '0123456789') {
        if (digit === VALID_GTIN_12[position]) continue;
        const mutated =
          VALID_GTIN_12.slice(0, position) +
          digit +
          VALID_GTIN_12.slice(position + 1);
        expect(isGtinCheckDigitValid(mutated)).toBe(false);
      }
    }
  });

  it('does NOT detect an adjacent transposition of digits differing by five', () => {
    // The limit of the guarantee, pinned so nobody claims more of it than it
    // gives. B1 is written in these terms: a decoder-read GTIN is VERIFIED,
    // which is not the same as proved.
    expect(isGtinCheckDigitValid(UNDETECTED_TRANSPOSITION)).toBe(true);
    expect(UNDETECTED_TRANSPOSITION).not.toBe(VALID_GTIN_12);
  });

  it('refuses what is not a retail GTIN at all', () => {
    // Same length rule as the canonical form, for the same reason: an 8-digit
    // read is a UPC-E or a GTIN-8 and only the symbology says which, so
    // "validating" one would confirm the wrong expansion.
    expect(isGtinCheckDigitValid('01234565')).toBe(false); // a valid UPC-E
    expect(isGtinCheckDigitValid('4011')).toBe(false); // a PLU has no check digit
    expect(isGtinCheckDigitValid('000000000000')).toBe(false);
    expect(isGtinCheckDigitValid(49000028911)).toBe(false); // a number, not digits
    expect(isGtinCheckDigitValid(null)).toBe(false);
  });
});

describe('toVerifiedGtin', () => {
  it('returns the canonical key only when the digits check out', () => {
    expect(toVerifiedGtin(VALID_GTIN_12)).toBe('00049000028911');
    expect(toVerifiedGtin('  0049000028911 ')).toBe('00049000028911');
    expect(toVerifiedGtin(DETECTED_TRANSPOSITION)).toBeNull();
    expect(toVerifiedGtin('01234565')).toBeNull();
    expect(toVerifiedGtin('4011')).toBeNull();
  });

  it('is what a write path calls, and is stricter than the shape alone', () => {
    // The distinction the two functions exist to keep: `toCanonicalGtin`
    // answers "what would this be stored as", `toVerifiedGtin` answers "may
    // this key a product record at all".
    expect(toCanonicalGtin(DETECTED_TRANSPOSITION)).toBe('00049000082911');
    expect(toVerifiedGtin(DETECTED_TRANSPOSITION)).toBeNull();
  });
});

describe('canonicalGtinSchema', () => {
  it('accepts the canonical form of a valid GTIN', () => {
    expect(canonicalGtinSchema.safeParse('00049000028911').success).toBe(true);
  });

  it('names the two failures apart, because they mean different things', () => {
    // A shape failure is a caller that skipped canonicalization; the schema
    // refuses to pad for it, because padding belongs where the symbology still
    // is (the decoder), and `receipt_product_records.gtin` says the same.
    const unpadded = canonicalGtinSchema.safeParse(VALID_GTIN_12);
    expect(unpadded.success).toBe(false);
    if (!unpadded.success) {
      expect(unpadded.error.issues[0]?.message).toBe(CANONICAL_GTIN_MESSAGE);
    }
    // A check-digit failure is digits that were never this barcode.
    const transposed = canonicalGtinSchema.safeParse('00049000082911');
    expect(transposed.success).toBe(false);
    if (!transposed.success) {
      expect(transposed.error.issues[0]?.message).toBe(
        GTIN_CHECK_DIGIT_MESSAGE,
      );
    }
    expect(canonicalGtinSchema.safeParse('01234565').success).toBe(false);
    expect(canonicalGtinSchema.safeParse(49000028911).success).toBe(false);
  });
});
