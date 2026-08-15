/**
 * The WebAssembly barcode decoder: the implementation every browser can run.
 *
 * THIS MODULE IS LOADED LAZILY AND MUST STAY THAT WAY (R8). Importing it pulls
 * in the zxing glue and, on first decode, a 1,065,634 byte `.wasm` binary. A
 * user who never scans a package must never pay for either, so nothing
 * imports this file statically: `loadWasmBarcodeDecoder.ts` reaches it through
 * a dynamic `import()`, and `vite.config.ts` exempts `barcode-detector` and
 * `zxing-wasm` from the vendor catch-all so Rollup can keep them in that
 * dynamic chunk.
 *
 * WHY THE BINARY IS SELF-HOSTED, AND WHY THAT IS NOT OPTIONAL. zxing-wasm
 * defaults `locateFile` to
 * `https://fastly.jsdelivr.net/npm/zxing-wasm@3.1.1/dist/reader/zxing_reader.wasm`.
 * Three independent reasons that cannot ship:
 *
 *   1. CSP. `index.html` lists no jsDelivr host in `connect-src`, so the fetch
 *      is blocked. It is blocked in PRODUCTION only, which is the failure mode
 *      that costs the most to find.
 *   2. Privacy. A runtime third-party fetch tells jsDelivr who is scanning.
 *   3. Offline. A CDN dependency cannot be cached by this app's service
 *      worker. Self-hosting does not by itself make scanning work offline
 *      (the service worker precaches `js|css|html` only, so the binary is
 *      still fetched over the network on a cold scan session), but it is the
 *      precondition for ever fixing that.
 *
 * `script-src` already carries `'unsafe-eval'`, so instantiating WebAssembly
 * needs no CSP change once the binary is same-origin.
 *
 * WHY `zxing-wasm` IS A DIRECT DEPENDENCY PINNED TO 3.1.1. `barcode-detector`
 * 3.2.1 bundles the zxing-wasm 3.1.1 JavaScript glue INTO its own output and
 * carries that build's `ZXING_WASM_SHA256`
 * (`6a858c01e076bab3a1bd413e4f2cf5e5e45f819a0d9441d83c66993bc48ed38f`). The
 * `?url` import below therefore has to resolve to that exact binary, not to
 * whatever `zxing-wasm` a range would float to.
 */

import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

import {
  RETAIL_BARCODE_FORMATS,
  toDecodedBarcodes,
  type BarcodeDecoder,
  type BarcodeImageSource,
  type DecodedBarcode,
} from './barcodeDecoder';

/**
 * Point the decoder at the binary Vite emitted beside the app's own assets.
 *
 * Module scope on purpose: it must be in force before the first `detect()`
 * instantiates the module, and this file is only evaluated when the lazy
 * chunk arrives. `prepareZXingModule` replaces the deprecated
 * `setZXingModuleOverrides`, and `fireImmediately` is left at its default so
 * the 1 MB binary is fetched by the first decode rather than by this import.
 */
prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) =>
      path.endsWith('.wasm') ? wasmUrl : prefix + path,
  },
});

/**
 * A decoder backed by zxing WebAssembly.
 *
 * One `BarcodeDetector` per decoder, reused across `decode` calls: the
 * expensive part (compiling and instantiating the module) happens once inside
 * zxing-wasm and is shared by every detector in the page.
 */
export function createWasmBarcodeDecoder(): BarcodeDecoder {
  const detector = new BarcodeDetector({
    formats: [...RETAIL_BARCODE_FORMATS],
  });

  return {
    implementation: 'wasm',
    async decode(source: BarcodeImageSource): Promise<DecodedBarcode[]> {
      return toDecodedBarcodes(await detector.detect(source));
    },
  };
}
