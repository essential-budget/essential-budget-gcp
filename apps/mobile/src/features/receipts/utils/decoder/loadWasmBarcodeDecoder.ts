/**
 * Lazy entry to the WebAssembly decoder (R8).
 *
 * NOT `lazyWithRetry`: that utility is typed `<T extends ComponentType<any>>`
 * and wraps `React.lazy`, so it only accepts React components, and the decoder
 * is a module. This reaches for the same two primitives that utility itself is
 * built from rather than widening it or repeating its retry loop.
 *
 * The retry exists because a lazily loaded chunk is one network request away
 * from a dead feature: the 2026-08-07 incident had intact chunks stall for 30+
 * seconds behind a CDN miss and fail, where one retry would have rendered the
 * page. `isChunkLoadError` keeps that retry to failed FETCHES: a module that
 * throws while evaluating is a bug, and fetching it again would only delay the
 * error. The defaults match `lazyWithRetry`'s for the same reason it chose
 * them, two retries at 500ms and 1s.
 *
 * None of that was reachable in a production build until the load claimed its
 * own chunk (D-083). A production build routes every dynamic `import()`
 * through Vite's `__vitePreload`, whose failure raises `vite:preloadError`,
 * and the global handler in `index.html` answered that by reloading the whole
 * app - out from under an open scan session, before the retry or the
 * recoverable error state could run. The claim tells that handler this chunk
 * has an owner.
 */

import { isChunkLoadError } from '@/core/utils/chunkLoadError';
import { retryWithBackoff } from '@/utils/retryWithBackoff';

import { withChunkRecoveryClaim } from './chunkRecoveryClaim';

import type { BarcodeDecoder } from './barcodeDecoder';

/** Extra attempts after the first, and the delay before the first retry. */
const MAX_RETRIES = 2;
const BASE_DELAY_MS = 500;

/**
 * The name Vite emits this chunk under, before the content hash:
 * `assets/wasmBarcodeDecoder.<hash>.js`. Asserted against real build output in
 * `decoderBuildOutput.test.ts`, because a name that stopped matching would
 * disarm the claim silently.
 */
export const WASM_DECODER_CHUNK_NAME = 'wasmBarcodeDecoder';

/**
 * Fetch the decoder chunk and build a decoder from it.
 *
 * Rejects, unchanged, when the chunk cannot be fetched after the retries, so
 * the caller can show a recoverable error rather than a spinner that never
 * ends.
 */
export async function loadWasmBarcodeDecoder(): Promise<BarcodeDecoder> {
  const module = await withChunkRecoveryClaim(WASM_DECODER_CHUNK_NAME, () =>
    retryWithBackoff(() => import('./wasmBarcodeDecoder'), {
      maxRetries: MAX_RETRIES,
      baseDelayMs: BASE_DELAY_MS,
      shouldRetryError: isChunkLoadError,
    }),
  );
  return module.createWasmBarcodeDecoder();
}
