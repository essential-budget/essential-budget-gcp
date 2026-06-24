/**
 * Public-link helpers for published lists/recipes (shopping-list + recipes plan,
 * section 8 - the viral loop). Pure + side-effect-isolated so they unit-test
 * without a DOM full of Capacitor: `publicUrlForSlug` is pure; `sharePublicLink`
 * touches only the standard web `navigator.share` / `navigator.clipboard` APIs
 * (no new dependency, works in the PWA), each guarded.
 *
 * The public URL points at the in-app PublishedView route (slice 6.1c.2), which
 * reads the price-free snapshot by slug (D8). We deliberately link to the app
 * route, not the raw `/api/published/:slug` JSON, so a recipient gets the
 * rendered page with an "add to my budget" path.
 */

/** The publicly shareable URL for a published artifact's slug (the PublishedView route). */
export function publicUrlForSlug(slug: string): string {
  const origin =
    typeof window !== 'undefined' && window.location
      ? window.location.origin
      : '';
  return `${origin}/published/${encodeURIComponent(slug)}`;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

/**
 * Offer the OS share sheet for a published artifact, falling back to copying the
 * link to the clipboard. Returns what happened so the caller can toast a "Link
 * copied" only on the copy path (a successful native share already shows its own
 * UI). A user-cancelled share is reported as 'cancelled' (silent), distinct from
 * 'failed' (both share and copy unavailable / errored).
 */
export async function sharePublicLink(
  title: string,
  slug: string,
): Promise<ShareOutcome> {
  const url = publicUrlForSlug(slug);
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          share?: (data: ShareData) => Promise<void>;
        })
      : undefined;

  if (nav?.share) {
    try {
      await nav.share({ title, url });
      return 'shared';
    } catch (err) {
      // AbortError = the user dismissed the share sheet: not a failure, do not
      // fall through to clipboard (they chose not to share).
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Any other share error (unsupported target, etc.): fall back to copy.
    }
  }

  if (nav?.clipboard?.writeText) {
    try {
      await nav.clipboard.writeText(url);
      return 'copied';
    } catch {
      return 'failed';
    }
  }

  return 'failed';
}
