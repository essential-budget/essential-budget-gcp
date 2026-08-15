/**
 * Which implementation answers, in every direction the platforms produce.
 *
 * The plan requires FOUR, not two, because the two obvious ones (the API is
 * there, the API is not there) are exactly the pair a
 * `'BarcodeDetector' in window` check would also pass. The two that refute
 * that predicate are the interesting ones: an interface that is present and
 * reports nothing usable, and an interface that reports everything and then
 * throws on a real image.
 *
 * THE PONYFILL MOCK IS TWO INSTRUMENTS AT ONCE. It stands in for the
 * WebAssembly decoder so no test here compiles a 1 MB module, and the flag its
 * factory sets answers a second question Vitest can only answer this way: has
 * anything imported the decoder chunk yet. That is why the first test in this
 * file is the one that must NOT load it. Vitest runs a file's tests in
 * declaration order, and once any test has pulled the chunk in the flag stays
 * true for the rest of the file.
 *
 * WHAT THIS FILE CANNOT SHOW. jsdom has no Barcode Detection API, so the
 * global here is always a stub. It proves the SELECTION, never that a real
 * platform decoder reads a real frame: that is R7's owner check on a real
 * Android phone and a real iPhone.
 */

import { describe, expect, it, vi, afterEach } from 'vitest';

import { logger } from '@/utils/Logger';

import { RETAIL_BARCODE_FORMATS } from './barcodeDecoder';
import { selectBarcodeDecoder } from './selectBarcodeDecoder';

import type { RawBarcodeDetection } from './barcodeDecoder';

/** Two different real GTINs, so a result says which decoder produced it. */
const NATIVE_RAW = '4006381333931';
const NATIVE_GTIN = '04006381333931';
const WASM_RAW = '0012345000065';
const WASM_GTIN = '00012345000065';

const evaluation = vi.hoisted(() => ({ ponyfillWasImported: false }));

vi.mock('barcode-detector/ponyfill', () => {
  evaluation.ponyfillWasImported = true;
  return {
    prepareZXingModule: vi.fn(),
    BarcodeDetector: class {
      detect = vi
        .fn()
        .mockResolvedValue([{ rawValue: WASM_RAW, format: 'ean_13' }]);
    },
  };
});

vi.mock('@/utils/Logger', () => ({
  logger: { warn: vi.fn(), log: vi.fn(), error: vi.fn() },
}));

/** The detector configuration a platform is pretending to be. */
interface NativeStub {
  formats?: readonly string[];
  supportedFormatsRejection?: Error;
  constructorError?: Error;
  detections?: RawBarcodeDetection[];
  detectRejection?: Error;
}

function stubNativeBarcodeDetector(stub: NativeStub): void {
  vi.stubGlobal(
    'BarcodeDetector',
    class {
      static getSupportedFormats(): Promise<readonly string[]> {
        return stub.supportedFormatsRejection
          ? Promise.reject(stub.supportedFormatsRejection)
          : Promise.resolve(stub.formats ?? []);
      }

      constructor() {
        if (stub.constructorError) throw stub.constructorError;
      }

      detect(): Promise<RawBarcodeDetection[]> {
        return stub.detectRejection
          ? Promise.reject(stub.detectRejection)
          : Promise.resolve(stub.detections ?? []);
      }
    },
  );
}

/** A platform that supports everything this feature asks for, and more. */
function stubWorkingNativeDetector(overrides: NativeStub = {}): void {
  stubNativeBarcodeDetector({
    formats: [...RETAIL_BARCODE_FORMATS, 'qr_code', 'code_128'],
    detections: [{ rawValue: NATIVE_RAW, format: 'ean_13' }],
    ...overrides,
  });
}

/** The decoders take a Blob or ImageData; every stub here ignores it. */
const IMAGE: Blob = new Blob([], { type: 'image/png' });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(logger.warn).mockClear();
});

describe('selectBarcodeDecoder', () => {
  it('chooses the native decoder when the platform reports every retail format, without loading the WebAssembly chunk', async () => {
    // FIRST IN THE FILE ON PURPOSE. The laziness assertion below is only
    // meaningful before any other test has pulled the decoder chunk in.
    expect(evaluation.ponyfillWasImported).toBe(false);
    stubWorkingNativeDetector();

    const decoder = await selectBarcodeDecoder();
    const decoded = await decoder.decode(IMAGE);

    expect(decoder.implementation).toBe('native');
    expect(decoded).toEqual([
      { gtin: NATIVE_GTIN, format: 'ean_13', rawValue: NATIVE_RAW },
    ]);
    // R8: a device with a native decoder pays for neither the zxing glue nor
    // the 1 MB binary behind it.
    expect(evaluation.ponyfillWasImported).toBe(false);
  });

  it('verifies a native detection through the same gate as the WebAssembly one (R6)', async () => {
    // '0012345000065' with the '1' and the '2' transposed. One interface, one
    // check digit rule: a native read is not trusted further than a
    // WebAssembly read because the platform produced it.
    stubWorkingNativeDetector({
      detections: [
        { rawValue: '0021345000065', format: 'ean_13' },
        { rawValue: NATIVE_RAW, format: 'ean_13' },
      ],
    });

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('native');
    expect(await decoder.decode(IMAGE)).toEqual([
      { gtin: NATIVE_GTIN, format: 'ean_13', rawValue: NATIVE_RAW },
    ]);
  });

  it('chooses WebAssembly when the Barcode Detection API is absent', async () => {
    // Every iOS browser, Firefox, and Chrome on Windows and Linux.
    vi.stubGlobal('BarcodeDetector', undefined);

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('wasm');
    expect(await decoder.decode(IMAGE)).toEqual([
      { gtin: WASM_GTIN, format: 'ean_13', rawValue: WASM_RAW },
    ]);
  });

  it('chooses WebAssembly when the API is present but reports NO formats', async () => {
    // The state a presence check cannot see: Safari 17+ with the Shape
    // Detection preference off, and an Android Chrome whose Play Services
    // barcode module has not downloaded yet. `'BarcodeDetector' in window` is
    // true here and would pick a decoder that cannot read anything.
    stubNativeBarcodeDetector({ formats: [] });

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('wasm');
  });

  it('chooses WebAssembly when the API reports a PARTIAL format list', async () => {
    // Partial desktop Chrome and Edge. Present, answering, and missing the
    // symbologies a US grocery package actually carries: every retail format
    // must be there, not merely some of them.
    stubNativeBarcodeDetector({
      formats: ['qr_code', 'code_128', 'ean_13', 'upc_a'],
    });

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('wasm');
  });

  it('chooses WebAssembly when the capability probe itself rejects', async () => {
    stubNativeBarcodeDetector({
      supportedFormatsRejection: new Error('probe unavailable'),
    });

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('wasm');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('chooses WebAssembly when constructing the native detector throws', async () => {
    // The specified reaction to an unsupported format. The probe above should
    // have prevented it; if it does not, the exception must not escape into
    // the scan session.
    stubWorkingNativeDetector({
      constructorError: new Error('NotSupportedError'),
    });

    const decoder = await selectBarcodeDecoder();

    expect(decoder.implementation).toBe('wasm');
    expect(logger.warn).toHaveBeenCalled();
  });

  it('chooses WebAssembly when a native detect throws, and answers the failed decode from it', async () => {
    // The direction no capability probe can reach: the platform reports every
    // format and then fails on a real image. The frame is not lost, and the
    // swap is permanent for the rest of the session.
    stubWorkingNativeDetector({
      detectRejection: new Error('barcode module unavailable'),
    });

    const decoder = await selectBarcodeDecoder();
    expect(decoder.implementation).toBe('native');

    const decoded = await decoder.decode(IMAGE);

    expect(decoded).toEqual([
      { gtin: WASM_GTIN, format: 'ean_13', rawValue: WASM_RAW },
    ]);
    expect(decoder.implementation).toBe('wasm');
    expect(logger.warn).toHaveBeenCalled();

    // The second decode goes straight to WebAssembly: no second rejected
    // native promise, no second chunk load.
    expect(await decoder.decode(IMAGE)).toEqual([
      { gtin: WASM_GTIN, format: 'ean_13', rawValue: WASM_RAW },
    ]);
  });

  it('chooses WebAssembly when the global cannot be interrogated', async () => {
    // Presence is not capability, in its bluntest form: something is bound to
    // the name and it is not a detector. Selecting on `'BarcodeDetector' in
    // window` would hand the scan session this object.
    vi.stubGlobal('BarcodeDetector', { detect: vi.fn() });
    expect(await selectBarcodeDecoder()).toHaveProperty(
      'implementation',
      'wasm',
    );

    // A constructor with no capability probe cannot be asked the only
    // question that decides this, so it is not usable either.
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect = vi.fn();
      },
    );
    expect(await selectBarcodeDecoder()).toHaveProperty(
      'implementation',
      'wasm',
    );
  });
});
