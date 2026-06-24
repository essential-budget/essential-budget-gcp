/**
 * Share an app invite (Plan 2.5, decision 6: the "build your area" recruiting
 * surface). v1 is a PLAIN share - no referral codes - framed around the local
 * benefit ("help build grocery prices for your area"). Hybrid, mirroring
 * shareRecap's native/web split:
 *
 *   - Native (iOS/Android): @capacitor/share with title/text/url.
 *   - Web / PWA: the Web Share API (the native sheet there), URL = the current
 *     origin (the correct canonical URL wherever the PWA is served).
 *   - No share sheet: copy the invite to the clipboard as a graceful fallback.
 *
 * Native builds get a text-only share when no http(s) origin is available
 * (avoids shipping a guessed domain). Never throws.
 *
 * NOTE: @capacitor/share is a native plugin; the next iOS/Android build needs
 * `npx cap sync` to register it (already pending from 2.0c).
 */

import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';

export type InviteShareOutcome =
  | 'shared'
  | 'copied'
  | 'cancelled'
  | 'unavailable';

export interface ShareInviteParams {
  title: string;
  text: string;
}

function isCancellation(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /cancel/i.test(message);
}

/** The canonical app URL to share: the PWA origin when it is an http(s) page,
 * otherwise null (native -> text-only share, no guessed domain). */
function shareUrl(): string | null {
  const origin =
    typeof window !== 'undefined' ? window.location?.origin : undefined;
  return origin && /^https?:\/\//.test(origin) ? origin : null;
}

/** Copy the invite text (with the URL appended when present) to the clipboard.
 * Returns 'copied' on success, else 'unavailable'. */
async function copyInviteToClipboard(
  params: ShareInviteParams,
  url: string | null,
): Promise<InviteShareOutcome> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(
        url ? `${params.text} ${url}` : params.text,
      );
      return 'copied';
    } catch {
      return 'unavailable';
    }
  }
  return 'unavailable';
}

export async function shareInvite(
  params: ShareInviteParams,
): Promise<InviteShareOutcome> {
  const url = shareUrl();
  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({
        title: params.title,
        text: params.text,
        ...(url ? { url } : {}),
        dialogTitle: params.title,
      });
      return 'shared';
    }

    const nav = navigator as Navigator;
    if (typeof nav.share === 'function') {
      await nav.share({
        title: params.title,
        text: params.text,
        ...(url ? { url } : {}),
      });
      return 'shared';
    }

    // No share sheet: copy the invite so the user can paste it anywhere.
    return await copyInviteToClipboard(params, url);
  } catch (error) {
    // A user cancellation is just that. But a REAL share failure (the sheet
    // exists and threw) must not silently drop the invite: fall back to the
    // clipboard, mirroring shareRecap's share-then-save fallback.
    if (isCancellation(error)) return 'cancelled';
    return copyInviteToClipboard(params, url);
  }
}
