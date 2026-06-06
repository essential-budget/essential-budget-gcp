import { makeSvgSanitizer } from '@my-eb-app/shared';

/**
 * Browser SVG sanitizer (security findings H5/L12). Uses the same allowlist
 * config as the backend so ingest and render agree. Route every untrusted SVG
 * (community/AI/user-authored) through this before inserting it into the DOM.
 *
 * Built LAZILY (memoized) on first use, NOT at module load: `Icon` imports this
 * module, so an eager `makeSvgSanitizer(window)` would run during every test's
 * module/mock hoisting — before jsdom's `window` is reliably ready — and throw.
 * Deferring to first call means it only runs at render time, when `window` is
 * always available.
 */
let sanitize: ((dirty: string) => string) | null = null;

/** Sanitize an untrusted SVG string before inserting it into the DOM. */
export function sanitizeSvg(dirty: string): string {
  if (!sanitize) {
    sanitize = makeSvgSanitizer(window);
  }
  return sanitize(dirty);
}
