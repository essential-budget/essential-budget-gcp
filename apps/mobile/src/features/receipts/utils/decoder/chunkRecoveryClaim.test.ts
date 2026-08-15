/**
 * D-083: what a failed decoder chunk does in a PRODUCTION build.
 *
 * Both halves matter and they pull against each other. `index.html`'s handler
 * hard-refreshes the app when a chunk fails, which is how a user stranded on a
 * stale deployed bundle gets onto the current one; that rescue must survive.
 * But a production build routes every dynamic `import()` through Vite's
 * `__vitePreload`, so the refresh also fired for the decoder chunk, and an
 * open scan session was reloaded out from under the user before B.1's retry
 * and its "Try again" could ever run.
 *
 * THE HANDLER UNDER TEST IS THE SHIPPED ONE. It is read out of `index.html`
 * and run in this window, because a copy of it in a test would keep passing
 * while the file that ships did something else.
 *
 * WHAT IS SIMULATED. jsdom has no bundler, so the failing chunk request is
 * stood in for by `failChunk`, which reproduces Vite 6.3.6's preload helper:
 * dispatch a cancelable `vite:preloadError` carrying the error as `payload`,
 * and `if (!e.defaultPrevented) throw err` (`preload` in
 * node_modules/vite/dist/node/chunks/dep-Bu492Fnd.js). That last line is why
 * cancelling the event is not a detail: a cancelled preload error is
 * swallowed and the import resolves with `undefined`, so a handler that
 * skipped only the refresh would still leave the importer nothing to catch.
 *
 * It is substituted at the retry's seam rather than by mocking the decoder
 * module, because Vitest replaces an error thrown by a module-mock factory
 * with one of its own, and the chunk-load error TEXT is precisely what the
 * retry keys on. Everything above that seam is real: the loader, its claim,
 * the real `retryWithBackoff` with the loader's own options, and the shipped
 * handler.
 *
 * What this file cannot do is watch a real browser fetch a real hashed chunk
 * and fail. The two facts a real build decides - that the emitted chunk is
 * named `wasmBarcodeDecoder`, and that Vite puts that name in the file name -
 * are asserted against actual build output in `decoderBuildOutput.test.ts`.
 * The state the rejection produces on screen is `ReceiptCameraModal.test.tsx`,
 * "offers a retry when the decoder cannot load, and recovers on it".
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { withChunkRecoveryClaim } from './chunkRecoveryClaim';
import {
  loadWasmBarcodeDecoder,
  WASM_DECODER_CHUNK_NAME,
} from './loadWasmBarcodeDecoder';

import type { RetryWithBackoffOptions } from '@/utils/retryWithBackoff';

const preload = vi.hoisted(() => {
  const state = {
    /** The chunk URL the loader's import fails on. */
    failingUrl: '',
    /** `defaultPrevented` after each dispatch, in order. */
    cancelled: [] as boolean[],
  };

  const failChunk = (url: string): Promise<unknown> => {
    const error = new Error(
      `Failed to fetch dynamically imported module: ${url}`,
    );
    const event = new Event('vite:preloadError', { cancelable: true });
    (event as Event & { payload?: unknown }).payload = error;
    window.dispatchEvent(event);
    state.cancelled.push(event.defaultPrevented);
    return event.defaultPrevented
      ? Promise.resolve(undefined)
      : Promise.reject(error);
  };

  return { state, failChunk };
});

vi.mock('@/utils/retryWithBackoff', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/utils/retryWithBackoff')>();
  return {
    ...actual,
    retryWithBackoff: (
      _load: () => Promise<unknown>,
      options?: RetryWithBackoffOptions<unknown>,
    ) =>
      actual.retryWithBackoff(
        () => preload.failChunk(preload.state.failingUrl),
        options,
      ),
  };
});

/** The registry the inline handler installs, as this file uses it. */
type Registry = {
  claim(chunkName: string): void;
  release(chunkName: string): void;
  isClaimed(subject: string): boolean;
};
const globals = globalThis as { __chunkRecoveryClaims?: Registry };
const registry = () => globals.__chunkRecoveryClaims!;

const HERE = dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = resolve(HERE, '../../../../..', 'index.html');

/** Run the inline handler that ships in `index.html` in this window. */
function installShippedHandler(): void {
  const html = readFileSync(INDEX_HTML, 'utf8');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1] ?? '')
    .filter((body) => body.includes('__chunkRecoveryClaims'));
  expect(inline).toHaveLength(1);
  new Function(inline[0]!)();
}

const reload = vi.fn();

describe('a lazy chunk that claims its own recovery (D-083)', () => {
  beforeAll(() => {
    // jsdom refuses to navigate, and the only question here is whether the
    // handler reloaded the app. Vitest gives each test file its own
    // environment, so nothing outside this file sees the replacement.
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { origin: window.location.origin, reload },
    });
    installShippedHandler();
  });

  beforeEach(() => {
    sessionStorage.clear(); // The handler's 30s refresh cooldown.
    reload.mockClear();
    preload.state.cancelled.length = 0;
    preload.state.failingUrl = `https://my.eb.app/assets/${WASM_DECODER_CHUNK_NAME}.Ck7695rP.js`;
    vi.useFakeTimers();
  });

  afterEach(() => vi.useRealTimers());

  it('leaves a claimed chunk to its importer instead of reloading the app', async () => {
    const load = loadWasmBarcodeDecoder();
    const rejects = expect(load).rejects.toThrow(
      /Failed to fetch dynamically imported module/,
    );
    await vi.advanceTimersByTimeAsync(1500); // 500ms then 1000ms of backoff.
    await rejects;

    // The whole point: the scan session is still open to offer "Try again".
    expect(reload).not.toHaveBeenCalled();
    // Left uncancelled on every attempt, which is the only reason the error
    // reached the retry at all, and the claim outlived all three.
    expect(preload.state.cancelled).toEqual([false, false, false]);
  });

  it('still refreshes an unclaimed chunk, so a stale bundle is still rescued', async () => {
    await preload
      .failChunk('https://my.eb.app/assets/planner.Ck7695rP.js')
      .catch(() => undefined);

    expect(preload.state.cancelled).toEqual([true]);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('releases the claim when the load fails, and not only when it succeeds', async () => {
    const load = loadWasmBarcodeDecoder();
    const rejects = expect(load).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(1500);
    await rejects;
    expect(reload).not.toHaveBeenCalled();

    // The same chunk, now with nothing in flight to recover it. A claim left
    // behind would disarm the rescue for this chunk for the whole session.
    await preload.failChunk(preload.state.failingUrl).catch(() => undefined);

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps a chunk claimed until the last holder releases it', () => {
    const url = '/assets/shared-chunk.Ck7695rP.js';
    registry().claim('shared-chunk');
    registry().claim('shared-chunk');
    registry().release('shared-chunk');
    expect(registry().isClaimed(url)).toBe(true);

    registry().release('shared-chunk');
    expect(registry().isClaimed(url)).toBe(false);
    // A release with nothing claimed must not drive the count negative.
    registry().release('shared-chunk');
    expect(registry().isClaimed(url)).toBe(false);
  });

  it('runs the load unclaimed when no handler is installed', async () => {
    const installed = registry();
    delete globals.__chunkRecoveryClaims;
    try {
      await expect(
        withChunkRecoveryClaim('any-chunk', async () => 'loaded'),
      ).resolves.toBe('loaded');
    } finally {
      globals.__chunkRecoveryClaims = installed;
    }
  });
});
