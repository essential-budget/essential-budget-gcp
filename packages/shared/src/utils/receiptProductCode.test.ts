import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  isPrintedProductCode,
  printedProductCodeSchema,
  refineReceiptLineProductCode,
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
