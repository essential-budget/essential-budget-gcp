/**
 * The WebAssembly decoder, run for real against real barcode images.
 *
 * THE FIXTURES. `__fixtures__/upc-a-012345000065.png` and
 * `__fixtures__/upc-e-01234565.png` were generated with `zxing-wasm`'s own
 * writer at the version this app reads with (3.1.1). They are the SAME trade
 * item in two symbologies: `01234565` is the compressed UPC-E form of the
 * UPC-A `012345000065`, so both must land on the one identity key
 * `00012345000065`.
 *
 * THE BINARY. The production module points `locateFile` at the URL Vite
 * emitted; there is no server here, so `beforeAll` replaces that with the
 * binary read straight off disk. `prepareZXingModule` replaces its cached
 * overrides, so this needs no seam in the production module: the import above
 * runs first and sets `locateFile`, the call below supersedes it. That the
 * emitted URL is same-origin is asserted against the real build output in
 * `decoderBuildOutput.test.ts`, which is the only place that can see it.
 *
 * WHY THE SOURCE IS `ImageData` AND NOT A `Blob`. jsdom has no
 * `createImageBitmap`, no `OffscreenCanvas`, no `HTMLImageElement.decode` and
 * no `Blob.arrayBuffer`, so nothing here can turn compressed image bytes into
 * pixels. `node-canvas` (already a devDependency) does the decoding a browser
 * would do, and the pixels then go through the same `decode()` a camera frame
 * takes. The zxing WebAssembly module really does read them.
 *
 * WHAT THIS CANNOT SHOW. This is Node with jsdom. It says nothing about a
 * camera frame on a real phone, which is an owner check on real devices (R7).
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { prepareZXingModule } from 'barcode-detector/ponyfill';
import { ImageData as NodeImageData, createCanvas, loadImage } from 'canvas';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createWasmBarcodeDecoder } from './wasmBarcodeDecoder';
import type { BarcodeImageSource } from './barcodeDecoder';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Both fixtures are this one trade item. */
const GTIN = '00012345000065';

/** The pixels of a fixture, as a canvas would hand them to a decoder. */
async function fixturePixels(name: string): Promise<BarcodeImageSource> {
  const image = await loadImage(join(HERE, '__fixtures__', name));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(
    0,
    0,
    image.width,
    image.height,
  ) as unknown as BarcodeImageSource;
}

beforeAll(() => {
  // node-canvas's ImageData is the only one this environment has; the decoder
  // recognises a source by `instanceof ImageData`.
  vi.stubGlobal('ImageData', NodeImageData);

  // Resolved through the package's own export map rather than a counted
  // relative path, so the test does not break when the tree moves.
  const wasm = readFileSync(
    createRequire(import.meta.url).resolve(
      'zxing-wasm/reader/zxing_reader.wasm',
    ),
  );
  prepareZXingModule({
    overrides: {
      wasmBinary: wasm.buffer.slice(
        wasm.byteOffset,
        wasm.byteOffset + wasm.byteLength,
      ) as ArrayBuffer,
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createWasmBarcodeDecoder', () => {
  it('decodes a known-good UPC-A image to its verified GTIN', async () => {
    const decoder = createWasmBarcodeDecoder();

    const decoded = await decoder.decode(
      await fixturePixels('upc-a-012345000065.png'),
    );

    expect(decoder.implementation).toBe('wasm');
    expect(decoded).toEqual([
      { gtin: GTIN, format: 'ean_13', rawValue: '0012345000065' },
    ]);
  }, 30_000);

  it('reports a UPC-E already expanded, so it keys the same item as its UPC-A', async () => {
    // Settled by measurement, not assumption: zxing normalizes a UPC-E to its
    // UPC-A before reporting it (the compressed digits stay behind under the
    // zxing `extra` key `UPCE`). This test is what would catch that changing.
    const decoded = await createWasmBarcodeDecoder().decode(
      await fixturePixels('upc-e-01234565.png'),
    );

    expect(decoded).toEqual([
      { gtin: GTIN, format: 'upc_e', rawValue: '0012345000065' },
    ]);
  }, 30_000);

  it('issues NO network request while decoding, so no image reaches a model (R6)', async () => {
    // The evidence R6 asks for that an origin check cannot give: an AI request
    // goes to this app's own origin. Nothing at all leaves the decode path.
    // The one request this path can make in production is the same-origin
    // `.wasm` fetch, which the binary supplied in `beforeAll` stands in for.
    const pixels = await fixturePixels('upc-a-012345000065.png');
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('the decode path must not make requests'));
    const xhrSpy = vi
      .spyOn(XMLHttpRequest.prototype, 'open')
      .mockImplementation(() => {
        throw new Error('the decode path must not make requests');
      });

    const decoded = await createWasmBarcodeDecoder().decode(pixels);

    expect(decoded).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
  }, 30_000);
});
