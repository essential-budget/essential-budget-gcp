/**
 * The one downscale-and-re-encode step every captured image goes through
 * before it is uploaded.
 *
 * WHY IT IS SHARED. Two kinds of picture leave this feature - a receipt and a
 * front-of-package photo - and they differ in exactly one respect: a receipt is
 * flattened to grayscale (it is text, and the model reads it better without the
 * colour), while a package keeps its colour (it becomes the row thumbnail, and
 * the packaging IS the thing being recognised). Everything else about them is
 * identical: the same decode, the same longest-edge budget, the same JPEG
 * quality, the same fallback to the original bytes when a browser cannot do it.
 * Written twice, those would drift, and the half that drifted would be the half
 * that decides whether an upload fits the server's cap.
 *
 * THE CAP IS WHY THIS EXISTS AT ALL. The camera asks for a 4096px stream and
 * captures the whole frame at quality 0.95, so on a phone with a good camera a
 * capture is several megabytes - and base64 adds a third on top of that. The
 * product-scan route caps its photograph at 1_900_000 base64 characters (about
 * 1.4MB of image), and the photograph travels in the SAME request as the
 * barcode facts: an oversized picture does not merely fail to upload, it 400s
 * the write and the barcode is not attached either. A shopper who took a photo
 * would lose the scan they took it for.
 */

import { decodeBase64Image } from './analysisFrame';

/** An encoded image ready to upload. */
export interface EncodedImage {
  base64: string;
  mimeType: string;
}

/**
 * Longest edge and quality for an upload. One pair for both kinds of picture:
 * a receipt's dense text is the harder read, so a budget that serves it serves
 * a package front (which is also read by the model, for its name and size).
 */
export const UPLOAD_MAX_DIMENSION = 1600;
export const UPLOAD_JPEG_QUALITY = 0.82;

/**
 * Under this, re-encoding costs more than it saves - and re-encoding a small
 * JPEG only degrades it.
 */
export const ENCODE_SKIP_BYTES = 200 * 1024;

/**
 * Decode a base64 image and re-encode it as a downscaled JPEG at the given
 * longest-edge budget and quality, optionally flattened to grayscale.
 *
 * NEVER ENLARGES: `scale` is capped at 1, so a picture already smaller than the
 * budget is re-encoded at its own size rather than blown up into a bigger file
 * that carries no more detail.
 *
 * Throws on any decode/encode failure so callers can fall back to the original
 * bytes.
 */
export async function encodeDownscaledJpeg(
  base64: string,
  mimeType: string,
  maxDimension: number,
  quality: number,
  grayscale: boolean,
): Promise<EncodedImage> {
  const img = await decodeBase64Image(base64, mimeType);

  const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
  const width = Math.round(img.width * scale);
  const height = Math.round(img.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  // Grayscale via filter where supported; the caller's fallback handles the rest
  if (grayscale) ctx.filter = 'grayscale(100%)';
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const processed = dataUrl.split(',')[1];
  if (!processed) throw new Error('Canvas encode failed');
  return { base64: processed, mimeType: 'image/jpeg' };
}

/**
 * Prepare a front-of-package photograph for upload (C.2): downscaled, IN
 * COLOUR, and small enough that it cannot take the barcode write down with it.
 *
 * Colour, unlike the receipt path, for two reasons that point the same way: the
 * picture becomes the line's thumbnail, where a grey smear of a package is
 * worth little more than no picture at all, and the model that reads the front
 * for a name and a size is reading packaging, which is colour.
 *
 * Falls back to the original bytes on any decode/encode failure, exactly as the
 * receipt path does - a browser that cannot re-encode should still be able to
 * record a scan, and the server normalizes whatever arrives.
 */
export async function preparePackagePhoto(
  photo: EncodedImage,
): Promise<EncodedImage> {
  // base64 inflates ~4/3 over raw bytes
  if (photo.base64.length * 0.75 <= ENCODE_SKIP_BYTES) return photo;
  try {
    return await encodeDownscaledJpeg(
      photo.base64,
      photo.mimeType,
      UPLOAD_MAX_DIMENSION,
      UPLOAD_JPEG_QUALITY,
      false,
    );
  } catch {
    return photo;
  }
}
