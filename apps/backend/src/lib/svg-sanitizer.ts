import { JSDOM } from 'jsdom';
import { makeSvgSanitizer } from '@my-eb-app/shared';

/**
 * Server-side SVG sanitization (security finding M4 — stored XSS on ingest).
 *
 * Builds one DOMPurify instance bound to a single JSDOM window, lazily and
 * memoized: the (heavy) JSDOM window is only constructed the first time an SVG
 * is actually sanitized, so importing a repository for non-SVG work never pays
 * for it. Same allowlist config as the frontend sanitizer (shared helper), so
 * ingest and render agree on what is safe.
 */
let sanitizer: ((dirty: string) => string) | null = null;

function getSanitizer(): (dirty: string) => string {
  if (!sanitizer) {
    sanitizer = makeSvgSanitizer(new JSDOM('').window);
  }
  return sanitizer;
}

/** Sanitize an untrusted SVG string before persisting it. */
export function sanitizeSvg(dirty: string): string {
  return getSanitizer()(dirty);
}
