/**
 * Share a rendered recap image (Plan 2, Phase 2.0c, decision 5: share to social
 * via the native share sheet). Hybrid, mirroring the `fileSaver` native/web
 * split so each surface gets the best path:
 *
 *   - Native app (iOS/Android): write the PNG to the cache, then `@capacitor/
 *     share` bridges to the real OS share sheet (its `files` takes file:// URIs,
 *     iOS/Android only).
 *   - Web / PWA: the Web Share API (`navigator.share({ files })`) IS the native
 *     share sheet there; guarded by `canShare` for file support.
 *   - Anywhere sharing is unavailable or declined-with-error: fall back to
 *     `saveFile` (download / save to Documents).
 *
 * The shared artifact is a static image, so no live data leaves the app beyond
 * what the user explicitly shares. Never throws: returns the outcome so the
 * caller can toast appropriately.
 *
 * NOTE: `@capacitor/share` is a native plugin; the next iOS/Android build needs
 * `npx cap sync` to register it (the web/PWA path and tests do not).
 */

import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { saveFile } from '@/utils/fileSaver';

export type RecapShareOutcome = 'shared' | 'saved' | 'cancelled' | 'error';

export interface ShareRecapParams {
  fileName: string;
  title: string;
  text: string;
}

function isCancellation(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /cancel/i.test(message);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1] ?? '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** Native share sheet via @capacitor/share (writes to the cache first). */
async function shareNative(
  blob: Blob,
  params: ShareRecapParams,
): Promise<RecapShareOutcome> {
  const base64 = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path: params.fileName,
    data: base64,
    directory: Directory.Cache,
  });
  try {
    await Share.share({
      title: params.title,
      text: params.text,
      files: [written.uri],
      dialogTitle: params.title,
    });
    return 'shared';
  } catch (error) {
    return isCancellation(error) ? 'cancelled' : 'error';
  }
}

/** Web Share API (the native sheet on iOS/Android PWAs). */
async function shareWeb(
  blob: Blob,
  params: ShareRecapParams,
): Promise<RecapShareOutcome | null> {
  const nav = navigator as Navigator & {
    canShare?: (data?: { files?: File[] }) => boolean;
  };
  if (typeof nav.share !== 'function') return null;
  const file = new File([blob], params.fileName, { type: 'image/png' });
  if (nav.canShare && !nav.canShare({ files: [file] })) return null;
  try {
    await nav.share({ title: params.title, text: params.text, files: [file] });
    return 'shared';
  } catch (error) {
    if (isCancellation(error)) return 'cancelled';
    return null; // real failure: let the caller fall back to a download
  }
}

/**
 * Share (or, failing that, save) a recap image. Returns the outcome; never
 * throws. 'saved' means the share sheet was unavailable and the image was
 * downloaded instead.
 */
export async function shareRecapImage(
  blob: Blob,
  params: ShareRecapParams,
): Promise<RecapShareOutcome> {
  try {
    if (Capacitor.isNativePlatform()) {
      const outcome = await shareNative(blob, params);
      if (outcome === 'error') {
        await saveFile(blob, params.fileName, 'image/png');
        return 'saved';
      }
      return outcome;
    }

    const webOutcome = await shareWeb(blob, params);
    if (webOutcome === 'shared' || webOutcome === 'cancelled') {
      return webOutcome;
    }
    await saveFile(blob, params.fileName, 'image/png');
    return 'saved';
  } catch {
    // Last-ditch: try a plain download, then report error if even that fails.
    try {
      await saveFile(blob, params.fileName, 'image/png');
      return 'saved';
    } catch {
      return 'error';
    }
  }
}
