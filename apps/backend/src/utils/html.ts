/**
 * Escapes the five HTML metacharacters so untrusted text can be interpolated
 * into an HTML document, attribute or email body without breaking out of it.
 *
 * One implementation for the whole backend: it began as a route-local helper
 * in `icon-set-download.routes.ts` (the downloadable icon gallery) and moved
 * here when the support desk's emails needed the same escape for a user's
 * message and name (support tickets A1, slice B.2). A second copy would be the
 * kind of duplication that gets one fix and not the other.
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
