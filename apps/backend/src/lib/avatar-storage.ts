/**
 * Avatar Storage Utilities
 *
 * Handles avatar image processing and storage operations.
 * In development: Uses data URLs stored in database
 * In production: Uses Google Cloud Storage (requires @google-cloud/storage)
 */

import sharp from 'sharp';

const AVATAR_BUCKET = process.env.AVATAR_BUCKET || 'my-eb-app-user-avatars';
const USE_CLOUD_STORAGE = process.env.USE_CLOUD_STORAGE === 'true';

/**
 * Process avatar image: resize to 256x256 and convert to WebP
 */
export async function processAvatarImage(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer)
    .resize(256, 256, {
      fit: 'cover',
      position: 'center',
    })
    .webp({ quality: 85 })
    .toBuffer();
}

/**
 * Upload avatar to storage
 * In production with USE_CLOUD_STORAGE=true, uploads to Google Cloud Storage
 * In development, returns a data URL that can be stored in the database
 */
export async function uploadAvatarToStorage(
  userId: string,
  imageBuffer: Buffer,
): Promise<string> {
  if (USE_CLOUD_STORAGE) {
    // Production: Use Google Cloud Storage
    // Dynamic import - marked as external in build config
    const { Storage } = await import('@google-cloud/storage');
    const storage = new Storage();
    const bucket = storage.bucket(AVATAR_BUCKET);
    const filename = `avatars/${userId}/avatar.webp`;
    const file = bucket.file(filename);

    await file.save(imageBuffer, {
      contentType: 'image/webp',
      metadata: {
        cacheControl: 'public, max-age=31536000', // 1 year cache
      },
    });

    return `https://storage.googleapis.com/${AVATAR_BUCKET}/${filename}`;
  }

  // Development: Use data URL (stored in database)
  const base64 = imageBuffer.toString('base64');
  return `data:image/webp;base64,${base64}`;
}

/**
 * Delete avatar from storage
 */
export async function deleteAvatarFromStorage(userId: string): Promise<void> {
  if (USE_CLOUD_STORAGE) {
    // Dynamic import - marked as external in build config
    const { Storage } = await import('@google-cloud/storage');
    const storage = new Storage();
    const bucket = storage.bucket(AVATAR_BUCKET);
    const filename = `avatars/${userId}/avatar.webp`;

    try {
      await bucket.file(filename).delete();
    } catch (error) {
      // Ignore if file doesn't exist
      if ((error as { code?: number }).code !== 404) {
        throw error;
      }
    }
  }
  // For development with data URLs, nothing to delete from storage
  // The database record will be cleared separately
}
