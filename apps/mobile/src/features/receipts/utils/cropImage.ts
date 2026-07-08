/**
 * Client-side receipt cropping (no AI). The user drags a rectangle over the
 * captured photo to trim the table/background out before upload; cropping BEFORE
 * the downscale in preprocessReceiptImage means the 1600px budget is spent on the
 * receipt itself (effectively higher resolution on the text) and the model sees
 * less clutter. Crop is optional and non-destructive by default: an untouched
 * capture uploads the full frame exactly as before (see isFullCrop). The backend
 * still re-normalizes every image with sharp, so a client crop is purely additive
 * and a failed crop safely falls back to the original bytes.
 *
 * A CropRect is normalized to [0,1] against the image's own pixels, so it is
 * independent of how large the photo is displayed for cropping.
 */

/** A crop region, normalized to [0,1] relative to the source image. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The four draggable corners of the crop rectangle. */
export type CropCorner = 'nw' | 'ne' | 'sw' | 'se';

/** The whole image: the default "no crop applied" region. */
export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/**
 * The crop box the cropper opens with: a modest inset so the handles are visible
 * inside the photo and it reads as "adjust me", without pre-trimming anything the
 * user did not ask to remove.
 */
export const DEFAULT_CROP_RECT: CropRect = {
  x: 0.06,
  y: 0.04,
  w: 0.88,
  h: 0.92,
};

/** Smallest allowed crop side (normalized): keeps the selection from collapsing
 * to a degenerate sliver that would crop to a 1px image. */
export const MIN_CROP_FRACTION = 0.1;

/** How close to the full frame still counts as "no crop" (float slop tolerance). */
const FULL_CROP_EPSILON = 0.005;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * True when the rect is (within slop) the whole image, so callers can skip the
 * crop entirely and upload the original bytes untouched. This is what makes an
 * un-cropped capture byte-for-byte identical to the pre-crop behavior.
 */
export function isFullCrop(rect: CropRect): boolean {
  return (
    rect.x <= FULL_CROP_EPSILON &&
    rect.y <= FULL_CROP_EPSILON &&
    rect.w >= 1 - FULL_CROP_EPSILON &&
    rect.h >= 1 - FULL_CROP_EPSILON
  );
}

/**
 * Clamp a rect fully inside [0,1] and enforce the minimum side, so no interaction
 * can produce an off-image or degenerate selection.
 */
export function clampCropRect(
  rect: CropRect,
  minFraction: number = MIN_CROP_FRACTION,
): CropRect {
  const x = clamp(rect.x, 0, 1 - minFraction);
  const y = clamp(rect.y, 0, 1 - minFraction);
  return {
    x,
    y,
    w: clamp(rect.w, minFraction, 1 - x),
    h: clamp(rect.h, minFraction, 1 - y),
  };
}

/**
 * Move the whole rect by a normalized delta, keeping its size and clamping so it
 * stays fully on the image (the edge simply stops at the border).
 */
export function moveCropRect(rect: CropRect, dx: number, dy: number): CropRect {
  const w = clamp(rect.w, MIN_CROP_FRACTION, 1);
  const h = clamp(rect.h, MIN_CROP_FRACTION, 1);
  return {
    x: clamp(rect.x + dx, 0, 1 - w),
    y: clamp(rect.y + dy, 0, 1 - h),
    w,
    h,
  };
}

/**
 * Drag one corner by a normalized delta while the opposite corner stays pinned.
 * Each moved edge is clamped inside the image and cannot cross the opposite edge
 * closer than MIN_CROP_FRACTION, so the rect never inverts or collapses.
 */
export function resizeCropCorner(
  rect: CropRect,
  corner: CropCorner,
  dx: number,
  dy: number,
  minFraction: number = MIN_CROP_FRACTION,
): CropRect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;

  if (corner === 'nw' || corner === 'sw') {
    left = clamp(rect.x + dx, 0, right - minFraction);
  } else {
    right = clamp(right + dx, left + minFraction, 1);
  }
  if (corner === 'nw' || corner === 'ne') {
    top = clamp(rect.y + dy, 0, bottom - minFraction);
  } else {
    bottom = clamp(bottom + dy, top + minFraction, 1);
  }

  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The size, in CSS pixels, at which an image of the given natural dimensions fits
 * inside a container with `object-fit: contain` (largest box preserving aspect that
 * fits both axes). The crop overlay sizes its frame to this box so the crop
 * rectangle maps 1:1 to the image pixels; a pure-CSS shrink-wrap cannot, because a
 * percentage `max-height` on the image will not resolve against an auto-height
 * frame, which breaks tall portrait captures. Returns a zero box for any
 * non-positive input (e.g. before the container is laid out or the image decoded).
 */
export function computeContainBox(
  containerWidth: number,
  containerHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } {
  if (
    containerWidth <= 0 ||
    containerHeight <= 0 ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(
    containerWidth / naturalWidth,
    containerHeight / naturalHeight,
  );
  return { width: naturalWidth * scale, height: naturalHeight * scale };
}

/** Source rectangle in pixels for canvas drawImage, clamped inside the image. */
export function cropRectToPixels(
  rect: CropRect,
  naturalWidth: number,
  naturalHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const c = clampCropRect(rect);
  const sx = clamp(
    Math.round(c.x * naturalWidth),
    0,
    Math.max(0, naturalWidth - 1),
  );
  const sy = clamp(
    Math.round(c.y * naturalHeight),
    0,
    Math.max(0, naturalHeight - 1),
  );
  return {
    sx,
    sy,
    sw: clamp(Math.round(c.w * naturalWidth), 1, naturalWidth - sx),
    sh: clamp(Math.round(c.h * naturalHeight), 1, naturalHeight - sy),
  };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

/** Decode a blob to something canvas can draw, preferring the cheaper
 * createImageBitmap and falling back to an <img>/object-URL where it is absent. */
async function decodeBlob(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image decode failed'));
      img.src = url;
    });
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    source: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    release: () => URL.revokeObjectURL(url),
  };
}

/**
 * Crop a captured image blob to the normalized rect, returning a new blob. Throws
 * on any decode/encode failure so the caller can fall back to the original blob;
 * the backend normalizes every image regardless, so an uncropped fallback is safe.
 */
export async function cropBlob(blob: Blob, rect: CropRect): Promise<Blob> {
  const decoded = await decodeBlob(blob);
  try {
    const { sx, sy, sw, sh } = cropRectToPixels(
      rect,
      decoded.width,
      decoded.height,
    );
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, sw, sh);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Crop encode failed'))),
        blob.type || 'image/jpeg',
        0.95,
      );
    });
  } finally {
    decoded.release();
  }
}
