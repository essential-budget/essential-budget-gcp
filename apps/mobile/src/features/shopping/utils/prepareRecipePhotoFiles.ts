/**
 * Turn dropped or browsed files into upload-ready recipe photos
 * (recipe photos plan, slice P.8c).
 *
 * Reuses the receipt capture path's preprocessing rather than duplicating it:
 * that step downscales client-side, which is what keeps a phone photo under the
 * request body cap. The server re-encodes regardless, so this is about the wire,
 * not the stored result.
 *
 * NON-IMAGES ARE DROPPED SILENTLY HERE, not sent and refused. A recipe photo has
 * no PDF path, unlike a receipt, and a dropped folder of mixed files should add
 * the pictures rather than fail wholesale on the first spreadsheet.
 */

import { prepareReceiptFiles } from '@/features/receipts/hooks/useReceiptCapture';

export interface PreparedRecipePhoto {
  base64: string;
  mimeType: string;
}

/**
 * Flatten the receipt capture path's result into plain photos.
 *
 * `pickFromLibrary` and `pickFiles` return PreparedReceipt objects, each of
 * which may carry several images (a long receipt). A recipe photo is one
 * picture, so every image becomes its own photo.
 */
export function flattenPreparedPhotos(
  prepared: { images: { base64: string; mimeType: string }[] }[],
): PreparedRecipePhoto[] {
  return prepared.flatMap((item) =>
    item.images.map((image) => ({
      base64: image.base64,
      mimeType: image.mimeType,
    })),
  );
}

export async function prepareRecipePhotoFiles(
  files: File[],
): Promise<PreparedRecipePhoto[]> {
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (images.length === 0) return [];

  return flattenPreparedPhotos(await prepareReceiptFiles(images, 'file'));
}
