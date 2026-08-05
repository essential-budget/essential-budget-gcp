/**
 * Recipe photo processing (recipe photos plan, slice P.3b).
 *
 * The client may preprocess, but the backend never trusts that: every upload is
 * re-encoded through sharp, which strips EXIF (including GPS coordinates from a
 * phone camera, which matter more here than for a receipt because photos travel
 * publicly when a recipe is published), applies orientation, caps dimensions and
 * produces a thumbnail.
 *
 * The chain matches `receipt-image.service.ts` deliberately: JPEG at quality 80,
 * longest edge 2000px, 320px thumbnail at quality 70. Owner decision, weighed
 * against PNG: PNG is lossless and runs 5-10x the bytes for a photograph, paid
 * on every upload and every view.
 *
 * This module does NOT decide whether a photo is allowed. Moderation is a
 * separate step and runs before anything is stored.
 */

import sharp from 'sharp';
import crypto from 'crypto';

/** Longest edge of the stored image. */
const MAX_IMAGE_DIMENSION = 2000;
const IMAGE_JPEG_QUALITY = 80;

const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_JPEG_QUALITY = 70;

/**
 * Most pixels we will decode. A "decompression bomb" is a small file that
 * expands to an enormous bitmap, so the guard has to run on the DECODED
 * dimensions before any resize, not on the uploaded byte count. 100 megapixels
 * is far above any real phone camera (a 48MP photo is 48 million) and far below
 * what would exhaust the container.
 */
const MAX_DECODED_PIXELS = 100_000_000;

/**
 * Storage paths for one photo, DERIVED from authorized ids.
 *
 * Nothing stores a path, and nothing accepts one from a request. The serve
 * route rebuilds this from the budget, recipe and image ids it has already
 * checked access to, so a crafted id can only ever address an object inside a
 * recipe the caller may read. A stored path would be a capability; a derived
 * one is not.
 *
 * The prefix is `recipes/`, NOT `receipts/`. The weekly orphan sweep deletes
 * anything under a scanned prefix that fails that prefix's pattern, so putting
 * photos under the receipts tree would have the receipt sweep delete every one
 * of them.
 */
export function recipeImagePaths(
  budgetId: string,
  recipeId: string,
  imageId: string,
): { imagePath: string; thumbnailPath: string } {
  return {
    imagePath: `recipes/${budgetId}/${recipeId}/${imageId}.jpg`,
    thumbnailPath: `recipes/${budgetId}/${recipeId}/${imageId}_thumb.jpg`,
  };
}

/**
 * Storage paths for one PUBLISHED copy of a photo (recipe photos plan, decision
 * 8), derived the same way and for the same reason.
 *
 * A third prefix, `published/`, deliberately separate from `recipes/`. The
 * published copy has a different lifetime (frozen with the snapshot, not with
 * the publisher's gallery), a different audience (world-readable), and a
 * different orphan-sweep policy, joined against `published_item_sets` rather
 * than `recipe_images`. Serving the public page from budget-scoped paths would
 * also put live budget ids in public URLs, which is the other half of why the
 * bytes are copied instead of referenced.
 *
 * The id space is the PUBLISHED row's: `publishedId` is the owning row, so an
 * imageId from one published recipe cannot address another's object, and the
 * public serve route checks the id against that snapshot's own image list before
 * building a path at all.
 */
export function publishedImagePaths(
  publishedId: string,
  imageId: string,
): { imagePath: string; thumbnailPath: string } {
  return {
    imagePath: `published/${publishedId}/${imageId}.jpg`,
    thumbnailPath: `published/${publishedId}/${imageId}_thumb.jpg`,
  };
}

export interface ProcessedRecipePhoto {
  imageBuffer: Buffer;
  thumbnailBuffer: Buffer;
  sha256: string;
  width: number;
  height: number;
  bytes: number;
  mimeType: 'image/jpeg';
}

/** Thrown when the upload cannot become a stored photo. The route turns this
 *  into the generic "try a different picture" response; the reason is for logs,
 *  never for the user. */
export class RecipePhotoProcessingError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'RecipePhotoProcessingError';
  }
}

/**
 * Re-encode an uploaded photo to the stored JPEG plus its thumbnail.
 *
 * `sha256` is computed over the RAW uploaded bytes, matching the receipt path,
 * so re-picking the same file is recognisable regardless of how we re-encode.
 */
export async function processRecipePhoto(
  rawUpload: Buffer,
): Promise<ProcessedRecipePhoto> {
  const sha256 = crypto.createHash('sha256').update(rawUpload).digest('hex');

  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(rawUpload).metadata();
  } catch (error) {
    // Anything sharp cannot even read the header of: a corrupt buffer, a
    // non-image, or HEIC, which stock sharp binaries do not decode. The client
    // re-encodes to JPEG before upload, so a HEIC arriving means something
    // upstream changed; failing cleanly here is what turns that into "try a
    // different picture" rather than a 500.
    throw new RecipePhotoProcessingError(
      `unreadable image: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // One check, both directions. sharp types these as possibly undefined, and
  // in practice it either throws above or reports real dimensions, so a
  // separate "no dimensions" branch would be unreachable code pretending to be
  // a safeguard. Zero and missing collapse to the same unusable case.
  //
  // This runs BEFORE the resize deliberately: resizing is where the bitmap is
  // materialised, so checking afterwards would be checking after the damage.
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const pixels = width * height;
  if (pixels <= 0 || pixels > MAX_DECODED_PIXELS) {
    throw new RecipePhotoProcessingError(
      `image too large to decode or has unusable dimensions: ${width}x${height}`,
    );
  }

  let imageBuffer: Buffer;
  try {
    // rotate() applies EXIF orientation; the re-encode then drops all metadata.
    imageBuffer = await sharp(rawUpload)
      .rotate()
      .resize({
        width: MAX_IMAGE_DIMENSION,
        height: MAX_IMAGE_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: IMAGE_JPEG_QUALITY })
      .toBuffer();
  } catch (error) {
    // The header parsed but the pixel data is truncated or corrupt.
    throw new RecipePhotoProcessingError(
      `could not re-encode image: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const thumbnailBuffer = await sharp(imageBuffer)
    .resize({ width: THUMBNAIL_WIDTH, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: THUMBNAIL_JPEG_QUALITY })
    .toBuffer();

  // Read the dimensions back off the ENCODED result rather than computing them:
  // orientation may have swapped the axes, and these values are what the client
  // uses to lay the gallery out before the bytes arrive.
  const stored = await sharp(imageBuffer).metadata();

  return {
    imageBuffer,
    thumbnailBuffer,
    sha256,
    width: stored.width ?? 0,
    height: stored.height ?? 0,
    bytes: imageBuffer.length,
    mimeType: 'image/jpeg',
  };
}
