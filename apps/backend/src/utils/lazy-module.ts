/**
 * Memoized lazy module loader.
 *
 * Defers `import()`-ing a heavy dependency until the first time it is actually
 * needed, so it stays off the cold-start path. Feature-specific SDKs (image
 * tracing, Cloud Vision/Language, Plaid, Gemini, Cloud Logging) are only used
 * by a handful of endpoints, but a static top-level `import` loads them on
 * every container boot. Wrapping the import here keeps boot lean while the
 * actual import still runs at most once per process.
 *
 * Usage:
 *   const loadSharp = lazyImport(() => import('sharp').then((m) => m.default));
 *   const sharp = await loadSharp();
 */
export function lazyImport<T>(loader: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => (cached ??= loader());
}
