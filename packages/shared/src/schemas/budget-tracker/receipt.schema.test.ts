import { describe, it, expect } from 'vitest';
import { ReceiptLineItemSchema } from './receipt.schema';

/**
 * The printed product code on a receipt line (backend migration 132, scan
 * accuracy D1). It is the identity key the parser reads a product from, so the
 * wire contract has to carry it: a produce PLU (4-5 digits), a UPC-A (12), an
 * EAN-13 (13) or a GTIN-14, and nothing at all on a line that prints no code.
 */
const line = (over: Record<string, unknown> = {}) => ({
  id: 'li-1',
  rcptId: 'r-1',
  bgt: 'b-1',
  line: 1,
  raw: 'SBR 8OZ PN 040822346130',
  tot: 348,
  cre: '2026-08-09T12:00:00.000Z',
  ...over,
});

describe('ReceiptLineItemSchema.upc', () => {
  it('carries the printed code exactly as scanned', () => {
    const parsed = ReceiptLineItemSchema.safeParse(
      line({ upc: '040822346130' }),
    );
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.upc).toBe('040822346130');
  });

  it('accepts a short produce PLU and a 14-digit GTIN', () => {
    for (const upc of ['4011', '00194346066780']) {
      const parsed = ReceiptLineItemSchema.safeParse(line({ upc }));
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.upc).toBe(upc);
    }
  });

  it('is absent, not empty, on a line that prints no code', () => {
    const parsed = ReceiptLineItemSchema.safeParse(line());
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.upc).toBeUndefined();
  });

  it('rejects a value longer than the column allows', () => {
    expect(
      ReceiptLineItemSchema.safeParse(line({ upc: '0'.repeat(21) })).success,
    ).toBe(false);
  });

  it('rejects text, an empty string and a price dressed up as a code', () => {
    // The field is identity, so the contract is the shape a receipt prints -
    // not "any string that fits the column". An empty string in particular
    // would read back as "no code" while still counting as a stored value.
    for (const upc of ['not-a-code', '', '1499', '3035550134', '08092026']) {
      expect(ReceiptLineItemSchema.safeParse(line({ upc })).success).toBe(
        false,
      );
    }
  });

  it("rejects a code that is the line's own price", () => {
    // $34.99 sits inside the 4-digit PLU band; only the line's money separates
    // a produce code from the price printed beside it.
    expect(
      ReceiptLineItemSchema.safeParse(line({ upc: '3499', tot: 3499 })).success,
    ).toBe(false);
    expect(
      ReceiptLineItemSchema.safeParse(line({ upc: '3499', tot: 700 })).success,
    ).toBe(true);
  });
});
