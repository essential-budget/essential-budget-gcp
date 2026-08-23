/**
 * What happens when the decoder chunk arrives, and what must not happen before.
 *
 * The mock of `barcode-detector/ponyfill` is the instrument, not the subject.
 * Vitest calls a mock factory the first time something actually imports that
 * module, so the flag it sets answers one question exactly: has the decoder
 * chunk been evaluated yet. Mocking it is also the only way to read the
 * overrides `wasmBarcodeDecoder` hands `prepareZXingModule` at module scope,
 * which is why the self-hosting assertion lives here rather than beside the
 * real decode.
 */

import { describe, expect, it, vi } from 'vitest';

import { isChunkLoadError } from '@/core/utils/chunkLoadError';
import { retryWithBackoff } from '@/utils/retryWithBackoff';

import { loadWasmBarcodeDecoder } from './loadWasmBarcodeDecoder';

const evaluation = vi.hoisted(() => ({ ponyfillWasImported: false }));

vi.mock('barcode-detector/ponyfill', () => {
  evaluation.ponyfillWasImported = true;
  return {
    prepareZXingModule: vi.fn(),
    BarcodeDetector: class {
      detect = vi.fn().mockResolvedValue([]);
    },
  };
});

// A spy over the REAL implementation: the retry still runs, and the test can
// also read what it was wired with.
vi.mock('@/utils/retryWithBackoff', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/utils/retryWithBackoff')>();
  return { ...actual, retryWithBackoff: vi.fn(actual.retryWithBackoff) };
});

describe('loadWasmBarcodeDecoder', () => {
  it('does not pull the decoder in at module load, and does when called', async () => {
    // Importing the loader is what a page does at boot. Nothing has been
    // fetched: if this flag is already true, the decoder is on the boot path.
    expect(evaluation.ponyfillWasImported).toBe(false);

    const decoder = await loadWasmBarcodeDecoder();

    expect(evaluation.ponyfillWasImported).toBe(true);
    expect(decoder.implementation).toBe('wasm');
    // This first call is what evaluates the decoder chunk. Under coverage
    // instrumentation on a loaded machine that took 5.2s (gate run,
    // 2026-08-22) against the 5s default, so the budget is explicit.
  }, 30_000);

  it('fetches the chunk through the shared retry, keyed on chunk-load errors', async () => {
    // The behaviour correction 2 to R8 asks for, without a second copy of the
    // retry loop: the import goes through `retryWithBackoff` (never a bare
    // `import()`, never `lazyWithRetry`, which only takes React components),
    // and only a failed FETCH is retried. A module that throws while
    // evaluating is a bug and must surface at once.
    await loadWasmBarcodeDecoder();

    expect(retryWithBackoff).toHaveBeenCalledWith(expect.any(Function), {
      maxRetries: 2,
      baseDelayMs: 500,
      shouldRetryError: isChunkLoadError,
    });
  });

  it('sends zxing to the self-hosted binary, never to the jsDelivr default', async () => {
    await loadWasmBarcodeDecoder();

    // Imported here and not at the top of the file: a static import would
    // evaluate the mock factory at load and destroy the laziness signal the
    // first test reads.
    const { prepareZXingModule } = await import('barcode-detector/ponyfill');
    const overrides =
      vi.mocked(prepareZXingModule).mock.calls[0]?.[0]?.overrides;
    const locateFile = overrides?.locateFile;
    expect(typeof locateFile).toBe('function');

    // The prefix is zxing's own default, the CDN host the production CSP has
    // no `connect-src` entry for. Whatever the override returns for the .wasm
    // must not be built from it.
    const cdn = 'https://fastly.jsdelivr.net/npm/zxing-wasm@3.1.1/dist/reader/';
    const located = locateFile!('zxing_reader.wasm', cdn);
    expect(located).not.toContain('jsdelivr');
    expect(located).toContain('zxing_reader');

    // Anything that is not the binary keeps zxing's own resolution.
    expect(locateFile!('zxing_reader.js', cdn)).toBe(`${cdn}zxing_reader.js`);
  });
});
