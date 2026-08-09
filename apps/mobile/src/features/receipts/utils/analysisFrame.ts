/**
 * Base64-image decode + downscaled RGBA analysis frame for the receipt
 * photo-quality pre-check (v2 pricing P2, decision D4). DOM-facing (Image +
 * canvas); the pure heuristics that consume the frame live in
 * receiptQualityCheck.ts, mirroring the sweepScan/receiptFraming split.
 *
 * Fails OPEN: any environment or decode problem (no 2d canvas, a corrupt
 * image) returns null and the caller skips the quality check. The pre-check
 * exists to save the user a wasted scan on an obviously bad photo; the
 * absence of analysis must never block an upload the backend could parse.
 *
 * The 2d-context capability probe runs BEFORE the image decode on purpose: in
 * an environment without a 2d canvas that yields a synchronous null instead
 * of a pointlessly decoded image. NOTE for tests: jsdom's Image never fires
 * its load events (its data URLs do not decode even though the repo's jsdom
 * HAS a real 2d canvas via the `canvas` package), so any jsdom test that
 * drives an upload flow must mock the quality gate / this reader; awaiting
 * the real reader there hangs. The gate's own suites stub Image + canvas at
 * this module's boundary instead.
 */

import type { GrayFrame } from './sweepScan';

/**
 * Longest analysis-frame edge. Blur shows up as the ABSENCE of crisp text
 * edges, and downscaling manufactures crispness (a 4px smear at capture size
 * becomes a 1px "edge" in a small thumbnail), so quality analysis needs near
 * upload resolution (1600px) rather than the tiny per-frame size the live
 * camera analyses use. Measured on the e2e fixture set: at 1200px sharp
 * receipts keep a crisp-edge fraction of 0.016 to 0.15 while a 5px blur
 * flattens all of them to 0.0.
 */
export const QUALITY_ANALYSIS_MAX_EDGE = 1200;

/**
 * Decode a base64 image into a ready-to-draw element. Rejects on decode
 * failure so callers can fall back (re-used by the grayscale upload encoder
 * and the quality pre-check; extracted from the encoder to keep one decode
 * path).
 */
export function decodeBase64Image(
  base64: string,
  mimeType: string,
): Promise<HTMLImageElement> {
  const img = new Image();
  return new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = `data:${mimeType};base64,${base64}`;
  });
}

/**
 * Rasterize a captured/picked image into an RGBA frame no larger than
 * `maxEdge` on its longest side, for the quality heuristics. Returns null
 * (fail open, see module header) when the environment cannot rasterize or the
 * image cannot be decoded.
 */
export async function imageToAnalysisFrame(
  base64: string,
  mimeType: string,
  maxEdge: number = QUALITY_ANALYSIS_MAX_EDGE,
): Promise<GrayFrame | null> {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const img = await decodeBase64Image(base64, mimeType);
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(img, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
}
