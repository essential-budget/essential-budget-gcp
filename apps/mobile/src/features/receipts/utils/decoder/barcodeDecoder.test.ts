/**
 * The verification gate every decoder implementation passes through (R6).
 *
 * These are pure: they take a detection as an implementation reports it and
 * assert what survives. The real decode of a real image lives in
 * `wasmBarcodeDecoder.test.ts`.
 */

import { describe, expect, it } from 'vitest';

import { RETAIL_BARCODE_FORMATS, toDecodedBarcode } from './barcodeDecoder';

/** The UPC-A on the committed fixture, as the decoder reports it. */
const UPC_A_RAW = '0012345000065';
const UPC_A_CANONICAL = '00012345000065';

describe('toDecodedBarcode', () => {
  it('verifies a retail GTIN and returns its canonical 14-digit form', () => {
    expect(toDecodedBarcode({ rawValue: UPC_A_RAW, format: 'ean_13' })).toEqual(
      {
        gtin: UPC_A_CANONICAL,
        format: 'ean_13',
        rawValue: UPC_A_RAW,
      },
    );
  });

  it('REJECTS a GTIN with two digits transposed (R6)', () => {
    // '0012345000065' with the '1' and the '2' swapped. The two differ by 1,
    // so the mod-10 check catches it. (A transposition of adjacent digits
    // differing by exactly 5 is invisible to mod-10 with 3/1 weights, which
    // is why this example is NAMED rather than generated.)
    const transposed = '0021345000065';
    expect(transposed).not.toBe(UPC_A_RAW);
    expect(transposed.length).toBe(UPC_A_RAW.length);

    expect(toDecodedBarcode({ rawValue: transposed, format: 'ean_13' })).toBe(
      null,
    );
  });

  it('refuses a symbology that is not a retail GTIN', () => {
    expect(toDecodedBarcode({ rawValue: UPC_A_RAW, format: 'qr_code' })).toBe(
      null,
    );
    expect(RETAIL_BARCODE_FORMATS).toEqual([
      'ean_13',
      'upc_a',
      'ean_8',
      'upc_e',
    ]);
  });

  it('refuses an 8-digit read, whose canonical form the digits cannot settle', () => {
    // '96385074' is a valid EAN-8. Its 14-digit form depends on whether the
    // symbol was an EAN-8 (pad) or a UPC-E (expand), and this layer will not
    // guess: see CANONICAL_GTIN_SOURCE_LENGTHS in the shared contract.
    expect(toDecodedBarcode({ rawValue: '96385074', format: 'ean_8' })).toBe(
      null,
    );
  });
});
