/**
 * Claiming a lazy chunk, so the global chunk-error handler leaves it alone.
 *
 * `index.html` installs a handler that hard-refreshes the app when a chunk
 * fails to load. That is the right answer for a stale deployed bundle asking
 * for a file that no longer exists, and the wrong answer for an import that
 * already handles its own failure: the refresh tears down whatever the user
 * was in the middle of, and the importer's retry and recoverable error state
 * never run at all. In a production build EVERY dynamic `import()` goes
 * through Vite's `__vitePreload`, so this is the path every lazy import takes
 * (D-083).
 *
 * An importer that owns recovery for its chunk wraps the import in
 * `withChunkRecoveryClaim`. While the claim is held, the handler skips both
 * the refresh AND `preventDefault()` for that chunk, because Vite rethrows a
 * preload error only when the event is left uncancelled, and that throw is
 * what the importer's retry catches.
 *
 * The claim is a chunk NAME, matched against the failed request's URL. Vite
 * emits `assets/<name>.<hash>.js`, so the name survives hashing while the URL
 * does not exist until build time.
 *
 * NOTE ON PLACEMENT: nothing here is specific to receipts or to the decoder,
 * and this belongs beside `chunkLoadError.ts` in `src/core/utils/`. It lives
 * here because the slice that wrote it owned only this directory; moving it is
 * a rename and two imports.
 */

/** The half of the registry a claiming importer uses. */
interface ChunkRecoveryClaims {
  claim(chunkName: string): void;
  release(chunkName: string): void;
}

function chunkRecoveryClaims(): ChunkRecoveryClaims | undefined {
  return (globalThis as { __chunkRecoveryClaims?: ChunkRecoveryClaims })
    .__chunkRecoveryClaims;
}

/**
 * Run `load` with a claim held on `chunkName`.
 *
 * The claim covers the WHOLE load, retries included, and is released however
 * the load ends: a claim left behind would silently disarm the stale-bundle
 * refresh for that chunk for the rest of the session. A missing registry (a
 * unit test, or any page that does not ship the inline handler) is not an
 * error: the load simply runs unclaimed.
 */
export async function withChunkRecoveryClaim<T>(
  chunkName: string,
  load: () => Promise<T>,
): Promise<T> {
  const claims = chunkRecoveryClaims();
  claims?.claim(chunkName);
  try {
    return await load();
  } finally {
    claims?.release(chunkName);
  }
}
