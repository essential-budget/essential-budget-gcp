/**
 * Recognizing a failed lazy-chunk load.
 *
 * A dynamic import can fail for two very different reasons, and the app
 * treats them differently:
 *
 * - The chunk is GONE. A new deploy replaced the hashed filenames and this
 *   tab is still running the old bundle, so the request 404s (or the host
 *   answers the SPA fallback, which arrives as HTML with the wrong MIME
 *   type). Reloading fixes it, because the fresh index.html names chunks
 *   that exist.
 * - The chunk is THERE but did not arrive: the CDN edge missed, the origin
 *   stalled, and the request timed out or failed in transit. Reloading does
 *   not help, because the reload re-requests the same stalling asset;
 *   retrying the fetch does (see lazyWithRetry).
 *
 * Both surface with the same browser error text, so this predicate only
 * answers "was this a chunk that failed to load", and the caller decides
 * what to do about it. The same patterns are duplicated in the inline
 * handler in index.html on purpose: that script has to run before any
 * module is fetched, so it cannot import this one.
 */

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'missing: failed to fetch',
  'error loading dynamically imported module',
  'chunkloaderror',
  'loading chunk',
  'loading css chunk',
  'mime type',
  'text/html',
];

/**
 * True when an error looks like a lazy chunk that failed to load. Written
 * defensively because this runs on values caught from anywhere, including
 * rejections that are not Error instances.
 */
export function isChunkLoadError(error: unknown): boolean {
  const candidate = error as
    | { message?: unknown; name?: unknown; stack?: unknown }
    | null
    | undefined;

  const haystacks = [
    typeof candidate?.message === 'string' ? candidate.message : '',
    typeof candidate?.name === 'string' ? candidate.name : '',
    typeof candidate?.stack === 'string' ? candidate.stack : '',
    String(error ?? ''),
  ].map((value) => value.toLowerCase());

  return CHUNK_ERROR_PATTERNS.some((pattern) =>
    haystacks.some((haystack) => haystack.includes(pattern)),
  );
}
