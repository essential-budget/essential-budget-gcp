/**
 * The browser-native barcode decoder: the fast path where the platform has one.
 *
 * This module reaches the Barcode Detection API through `globalThis` and
 * NEVER imports `barcode-detector`. That is not a style choice, it is the
 * whole point of the file twice over:
 *
 *   1. R8. The WebAssembly decoder costs a 1,065,634 byte binary plus its
 *      glue. A phone that has a native decoder must download neither, so
 *      nothing on this path may reference the package that pulls them in.
 *   2. The ponyfill's `BarcodeDetector.getSupportedFormats()` returns the
 *      FULL format list unconditionally, because it answers for zxing rather
 *      than for the platform. Asking it whether the platform supports
 *      `ean_13` always says yes, on every browser, which would select
 *      "native" on an iPhone that has no native decoder at all. The capability
 *      question only has a truthful answer when it is put to the global.
 *
 * WHY THE PREDICATE IS THE FORMAT LIST AND NOT `'BarcodeDetector' in window`.
 * From MDN browser-compat-data `api/BarcodeDetector.json` (read 2026-08-12),
 * three states break a presence check:
 *
 *   - Safari 17+ on macOS and iOS exposes the interface behind the "Shape
 *     Detection API" preference, off by default. Presence can be true where
 *     the API cannot be used.
 *   - Chrome and Edge on desktop expose it on macOS while, below Chrome 113,
 *     it silently failed on macOS Ventura and above.
 *   - Android Chrome exposes it before Play Services has downloaded the
 *     barcode module, and it cannot decode until that lands.
 *
 * `getSupportedFormats()` is the question the platform answers honestly in all
 * three: it resolves empty or short when the implementation is not usable.
 * Chrome on Windows and Linux does not expose the interface at all, so the
 * cheap presence check still short-circuits before any await there.
 *
 * NO UPC-E EXPANSION IS WRITTEN HERE, AND THAT IS A DECISION, NOT AN
 * OVERSIGHT. B.1 measured that the WebAssembly path reports a UPC-E symbol
 * ALREADY expanded to its 13-digit UPC-A form, so it needed no expander. What
 * a native implementation reports for a UPC-E cannot be measured on this
 * host: macOS Chrome does not expose a usable native decoder, so no test here
 * can see it and the real-device check is an owner step. Writing an expander
 * against an unmeasured platform would be guessing at the shape of an
 * identity key, and a wrong key is not a missing product record, it is
 * somebody else's product wearing this one's name. So a compressed 8-digit
 * `upc_e` from a native decoder is refused by `toDecodedBarcode` and the scan
 * yields nothing, which is the safe failure. See the "Open on the native
 * path" section of `docs/implementation/receipt-barcode-decoder.md`.
 */

import { logger } from '@/utils/Logger';

import {
  RETAIL_BARCODE_FORMATS,
  toDecodedBarcodes,
  type BarcodeDecoder,
  type BarcodeImageSource,
  type RawBarcodeDetection,
} from './barcodeDecoder';

/**
 * The slice of the Barcode Detection API this feature uses.
 *
 * Declared here because TypeScript's DOM library does not ship
 * `BarcodeDetector` (checked against typescript 5.9.3: zero occurrences in
 * `lib.dom.d.ts`), and because the shape is read off an untyped global either
 * way. A detection is typed as `RawBarcodeDetection`, the same pre-verification
 * shape the WebAssembly path reports, rather than a second near-identical
 * interface: a native result carries `boundingBox` and `cornerPoints` too, and
 * this layer uses neither.
 */
interface NativeBarcodeDetector {
  detect(source: BarcodeImageSource): Promise<RawBarcodeDetection[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options: { formats: string[] }): NativeBarcodeDetector;
  getSupportedFormats(): Promise<readonly string[]>;
}

/**
 * The global constructor, or null when what is there cannot be used.
 *
 * Two shape checks rather than `in`: something must be constructible AND
 * carry the static this selection depends on. A global that is present but
 * missing `getSupportedFormats` is not an implementation this code can
 * interrogate, and treating it as one would put an un-probed decoder on the
 * scan path.
 */
function getNativeBarcodeDetectorConstructor(): NativeBarcodeDetectorConstructor | null {
  const candidate = (globalThis as { BarcodeDetector?: unknown })
    .BarcodeDetector;
  if (typeof candidate !== 'function') return null;
  const withStatics = candidate as Partial<NativeBarcodeDetectorConstructor>;
  if (typeof withStatics.getSupportedFormats !== 'function') return null;
  return candidate as NativeBarcodeDetectorConstructor;
}

/**
 * A decoder backed by the platform's own detector, or null to fall back.
 *
 * Null on every route to "this platform cannot decode a retail barcode": the
 * interface is absent, the format list is empty or missing one of the four
 * retail symbologies, `getSupportedFormats()` rejects, or the constructor
 * throws (the specified reaction to a format it does not support, which the
 * check above should have prevented and which must not become an exception
 * escaping the scan session either way).
 *
 * A native detect that throws is NOT handled here. It cannot be: nothing is
 * known about it until an image is decoded. `selectBarcodeDecoder` owns that
 * fallback.
 */
export async function createNativeBarcodeDecoder(): Promise<BarcodeDecoder | null> {
  const NativeBarcodeDetector = getNativeBarcodeDetectorConstructor();
  if (NativeBarcodeDetector === null) return null;

  try {
    const supported = await NativeBarcodeDetector.getSupportedFormats();
    const usable = RETAIL_BARCODE_FORMATS.every((format) =>
      supported.includes(format),
    );
    if (!usable) return null;

    const detector = new NativeBarcodeDetector({
      formats: [...RETAIL_BARCODE_FORMATS],
    });

    return {
      implementation: 'native',
      decode: async (source: BarcodeImageSource) =>
        toDecodedBarcodes(await detector.detect(source)),
    };
  } catch (error) {
    logger.warn('Native barcode detector unusable, falling back', error);
    return null;
  }
}
