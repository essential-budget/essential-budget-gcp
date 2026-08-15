/**
 * The barcode decoder seam: ONE interface, two implementations (R7).
 *
 * A package barcode is the IDENTITY of a trade item, so this layer has one
 * job beyond reading pixels: it never hands back digits it has not verified.
 * `toDecodedBarcode` is the single gate both implementations pass their
 * detections through, so the check-digit rule (R6) cannot hold on the
 * WebAssembly path and be skipped on the browser-native one.
 *
 * WHY AN INTERFACE AT ALL. The browser-native Barcode Detection API is
 * present and usable on Android Chrome and absent, flag-gated or silently
 * broken almost everywhere else, so the feature needs a WebAssembly decoder
 * as well. Both are selected at runtime behind this type (slice B.2), and
 * `implementation` is what lets a test say WHICH one answered: the reason
 * this feature uses `barcode-detector/ponyfill` and never its `/polyfill`
 * entry is that the polyfill assigns `globalThis.BarcodeDetector ??= ...`,
 * after which nothing can tell the two paths apart.
 */

import { toVerifiedGtin } from '@my-eb-app/shared';

/**
 * The symbologies a US grocery package carries, and the only ones either
 * implementation is asked for.
 *
 * `upc_a` and `ean_8` are requested even though neither produces a stored
 * product record on its own:
 *
 *   - a UPC-A symbol comes back from the WebAssembly decoder labelled
 *     `ean_13` (zxing reports the 13-digit form of the same trade item), but
 *     the browser-native API does report `upc_a`, and asking for a format the
 *     platform will never emit costs nothing;
 *   - an `ean_8` read is refused downstream by `toVerifiedGtin`, which
 *     accepts 12, 13 and 14 digits only. Asking for it anyway keeps "we read
 *     a barcode we cannot key on" distinguishable from "we found no barcode",
 *     which is a different message to show a user.
 */
export const RETAIL_BARCODE_FORMATS = [
  'ean_13',
  'upc_a',
  'ean_8',
  'upc_e',
] as const;

export type RetailBarcodeFormat = (typeof RETAIL_BARCODE_FORMATS)[number];

/**
 * What a caller may hand a decoder. Deliberately the narrow intersection of
 * what both implementations accept everywhere they run: a `Blob` (a captured
 * still, a file) or raw `ImageData` (a frame lifted off a canvas).
 */
export type BarcodeImageSource = Blob | ImageData;

/** Which implementation answered. Only a test and a diagnostic care. */
export type BarcodeDecoderImplementation = 'wasm' | 'native';

/** One verified retail barcode. */
export interface DecodedBarcode {
  /** The canonical 14-digit GTIN, check digit verified. The identity key. */
  gtin: string;
  /** The symbology the decoder reported. */
  format: RetailBarcodeFormat;
  /** The value exactly as the decoder reported it, before canonicalization. */
  rawValue: string;
}

export interface BarcodeDecoder {
  readonly implementation: BarcodeDecoderImplementation;
  /** Every verified retail barcode in the image, in the decoder's own order. */
  decode(source: BarcodeImageSource): Promise<DecodedBarcode[]>;
}

/**
 * A detection as either implementation reports it, before verification.
 * `format` is a plain string because the two implementations draw from
 * different (overlapping) format vocabularies.
 */
export interface RawBarcodeDetection {
  rawValue: string;
  format: string;
}

function isRetailBarcodeFormat(format: string): format is RetailBarcodeFormat {
  return (RETAIL_BARCODE_FORMATS as readonly string[]).includes(format);
}

/**
 * A raw detection turned into a verified identity key, or null.
 *
 * Null for anything that is not a retail symbology, anything that is not a
 * GTIN in shape, and anything whose check digit does not hold. The last of
 * those is the whole point (R6): a wrong GTIN is not a missing record, it is
 * somebody else's product wearing this one's name and photograph, and nothing
 * downstream can notice.
 *
 * UPC-E NEEDS NO EXPANSION ON THE WEBASSEMBLY PATH, measured rather than
 * assumed. zxing-cpp normalizes a UPC-E symbol before it reports it: reading
 * a real UPC-E `01234565` through `barcode-detector/ponyfill` 3.2.1 returns
 * `format: 'upc_e'` with `rawValue: '0012345000065'`, which is the EXPANDED
 * UPC-A `012345000065` in its 13-digit form, and it preserves the original
 * compressed digits separately under the zxing `extra` key `UPCE`. So the
 * value that arrives here is already a 13-digit GTIN and canonicalizes to the
 * same `00012345000065` as a scan of the same item's UPC-A symbol.
 *
 * That is a fact about THIS decoder, not about the platform. If a
 * browser-native implementation reports a compressed 8-digit `upc_e` value,
 * `toVerifiedGtin` returns null and the scan yields nothing, which is the
 * safe failure: no expansion logic is written here speculatively, because a
 * wrong expansion would confirm a key that is not this trade item's.
 */
export function toDecodedBarcode(
  detection: RawBarcodeDetection,
): DecodedBarcode | null {
  if (!isRetailBarcodeFormat(detection.format)) return null;
  const gtin = toVerifiedGtin(detection.rawValue);
  if (gtin === null) return null;
  return { gtin, format: detection.format, rawValue: detection.rawValue };
}

/**
 * One decoder's detections, verified, with everything that failed dropped.
 *
 * Both implementations return through this rather than mapping for
 * themselves, so "which detections survive" has exactly one definition. The
 * gate above cannot be skipped on one path while it holds on the other, and
 * neither can the dropping: an unverified detection is not surfaced as a
 * lower-confidence read, it is not surfaced at all.
 */
export function toDecodedBarcodes(
  detections: readonly RawBarcodeDetection[],
): DecodedBarcode[] {
  return detections
    .map((detection) => toDecodedBarcode(detection))
    .filter((decoded): decoded is DecodedBarcode => decoded !== null);
}
