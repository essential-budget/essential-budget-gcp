/**
 * Receipt image processing + Storage I/O (receipt plan 1, section 7.1).
 *
 * The client preprocesses (document-scan crop, downscale, grayscale JPEG),
 * but the backend never trusts that: every upload is re-encoded through
 * sharp (strips EXIF, fixes orientation, caps dimensions), thumbnailed,
 * and hashed. sha256 is computed over the RAW uploaded bytes so re-picking
 * the same file dedups regardless of our re-encode; the perceptual hash is
 * computed over the normalized image so a re-scan of the same paper receipt
 * is caught before any AI spend (D8 pre-parse dedup).
 */

import sharp from 'sharp';
import crypto from 'crypto';
import '../lib/firebase-admin'; // ensures the admin app is initialized
import { getReceiptStorageBucketName } from './receipt-storage.service';

/** Longest edge of the stored image; receipts stay legible well below this. */
const MAX_IMAGE_DIMENSION = 2000;
const IMAGE_JPEG_QUALITY = 80;
/** Thumbnail width for list rows; list views never load full images. */
const THUMBNAIL_WIDTH = 320;
const THUMBNAIL_JPEG_QUALITY = 70;

export interface ProcessedReceiptImage {
  imageBuffer: Buffer;
  thumbnailBuffer: Buffer;
  /** Hash of the raw uploaded bytes (exact-file dedup, plan 3 pre-check). */
  sha256: string;
  /** 64-bit dHash of the normalized image, 16 hex chars (pre-parse dedup). */
  phash: string;
  mimeType: 'image/jpeg';
}

/**
 * A processed PDF receipt (electronic receipt). The display image, thumbnail
 * and perceptual hash come from the client-rendered first page; the exact-dup
 * sha256 is over the PDF bytes themselves, so re-importing the same file dedups
 * regardless of how we render it. The original PDF is stored and sent to the
 * parser as a document.
 */
export interface ProcessedReceiptPdf extends ProcessedReceiptImage {
  pdfBuffer: Buffer;
}

/**
 * 64-bit difference hash: 9x8 grayscale downsample, each bit = "pixel
 * brighter than its right neighbor". Robust to re-encoding and mild
 * lighting changes - exactly the re-scan case we need to catch. Pure
 * deterministic code (D1), no new dependency.
 */
export async function computeImageDHash(image: Buffer): Promise<string> {
  const { data } = await sharp(image)
    .grayscale()
    .resize(9, 8, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let hash = 0n;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = data[row * 9 + col];
      const right = data[row * 9 + col + 1];
      hash = (hash << 1n) | (left > right ? 1n : 0n);
    }
  }
  return hash.toString(16).padStart(16, '0');
}

/** Hamming distance between two 16-hex-char dHashes (0 = identical). */
export function dHashDistance(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

/** Two receipt images this close are treated as the same physical receipt. */
export const PHASH_DUPLICATE_DISTANCE = 6;

export async function processReceiptImage(
  rawUpload: Buffer,
): Promise<ProcessedReceiptImage> {
  const sha256 = crypto.createHash('sha256').update(rawUpload).digest('hex');

  // rotate() applies EXIF orientation, then EXIF is dropped by re-encode
  const imageBuffer = await sharp(rawUpload)
    .rotate()
    .resize({
      width: MAX_IMAGE_DIMENSION,
      height: MAX_IMAGE_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: IMAGE_JPEG_QUALITY })
    .toBuffer();

  const thumbnailBuffer = await sharp(imageBuffer)
    .resize({ width: THUMBNAIL_WIDTH, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: THUMBNAIL_JPEG_QUALITY })
    .toBuffer();

  const phash = await computeImageDHash(imageBuffer);

  return {
    imageBuffer,
    thumbnailBuffer,
    sha256,
    phash,
    mimeType: 'image/jpeg',
  };
}

/** Longest receipt PDF (pages); a receipt is not a long statement. The client
 * caps this too, but the server re-checks as defense in depth. */
export const MAX_RECEIPT_PDF_PAGES = 15;

/**
 * Validate an uploaded PDF: magic bytes, parseability, and a page cap. Loading
 * with pdf-lib (already a backend dependency, used by the tax report) doubles
 * as a structural check - a corrupt PDF fails here rather than reaching the
 * model.
 */
export async function validateReceiptPdf(
  pdf: Buffer,
): Promise<{ ok: true; pages: number } | { ok: false; error: string }> {
  if (pdf.length < 5 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
    return { ok: false, error: 'That file is not a valid PDF.' };
  }
  try {
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    const pages = doc.getPageCount();
    if (pages > MAX_RECEIPT_PDF_PAGES) {
      return {
        ok: false,
        error: `This PDF has ${pages} pages; a receipt is limited to ${MAX_RECEIPT_PDF_PAGES}.`,
      };
    }
    return { ok: true, pages };
  } catch {
    return { ok: false, error: 'That PDF could not be read.' };
  }
}

/**
 * Process a PDF receipt: the display image, thumbnail and perceptual hash come
 * from the client-rendered first page (reusing the image pipeline), while the
 * exact-dup sha256 is computed over the PDF bytes themselves.
 */
export async function processReceiptPdf(
  pdfBuffer: Buffer,
  renderedFirstPage: Buffer,
): Promise<ProcessedReceiptPdf> {
  const fromImage = await processReceiptImage(renderedFirstPage);
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  return { ...fromImage, sha256, pdfBuffer };
}

/** Canonical Storage object paths for a receipt's image pair. */
export function receiptImagePaths(
  budgetId: string,
  receiptId: string,
): { imagePath: string; thumbnailPath: string } {
  return {
    imagePath: `receipts/${budgetId}/${receiptId}.jpg`,
    thumbnailPath: `receipts/${budgetId}/${receiptId}_thumb.jpg`,
  };
}

/** Storage path for the original PDF of an electronic receipt. */
export function receiptPdfPath(budgetId: string, receiptId: string): string {
  return `receipts/${budgetId}/${receiptId}.pdf`;
}

/** Maximum photos of ONE long receipt merged into a single parse. */
export const MAX_RECEIPT_SEGMENTS = 3;

/**
 * Segment paths for a multi-photo (long) receipt. Segment 1 is the
 * canonical image_path; later segments derive from the count, so no
 * per-segment rows are needed: receipts/{b}/{r}.jpg, _seg2.jpg, _seg3.jpg.
 */
export function receiptSegmentPaths(
  budgetId: string,
  receiptId: string,
  segmentCount: number,
): string[] {
  const paths = [`receipts/${budgetId}/${receiptId}.jpg`];
  for (let segment = 2; segment <= segmentCount; segment++) {
    paths.push(`receipts/${budgetId}/${receiptId}_seg${segment}.jpg`);
  }
  return paths;
}

/**
 * The Storage object path for a requested image segment. `segmentParam` is the
 * raw 1-based `?segment=` query value; anything non-integer or outside
 * [1, segmentCount] falls back to segment 1 (the primary photo). The path is
 * DERIVED from the count, so a bad or hostile value can only ever address this
 * receipt's own objects, never a foreign path.
 */
export function receiptSegmentObjectPath(
  budgetId: string,
  receiptId: string,
  segmentCount: number,
  segmentParam?: string,
): string {
  const raw = Number(segmentParam ?? '1');
  const segment =
    Number.isInteger(raw) && raw >= 1 && raw <= segmentCount ? raw : 1;
  return receiptSegmentPaths(budgetId, receiptId, segmentCount)[segment - 1];
}

async function getBucket() {
  const { getStorage } = await import('firebase-admin/storage');
  return getStorage().bucket(getReceiptStorageBucketName());
}

/**
 * Filesystem storage driver for e2e and credential-free local dev: when
 * RECEIPT_STORAGE_DIR is set, objects live under that directory using the
 * same canonical paths. No Storage emulator exists in the e2e harness, so
 * this keeps the capture flow hermetic there; production always uses the
 * Firebase bucket.
 */
function fsStorageDir(): string | null {
  return process.env.RECEIPT_STORAGE_DIR || null;
}

export async function uploadReceiptImages(
  paths: { imagePath: string; thumbnailPath: string },
  image: Buffer,
  thumbnail: Buffer,
): Promise<void> {
  const dir = fsStorageDir();
  if (dir) {
    const { mkdir, writeFile } = await import('fs/promises');
    const { dirname, join } = await import('path');
    await mkdir(dirname(join(dir, paths.imagePath)), { recursive: true });
    await Promise.all([
      writeFile(join(dir, paths.imagePath), image),
      writeFile(join(dir, paths.thumbnailPath), thumbnail),
    ]);
    return;
  }
  const bucket = await getBucket();
  await Promise.all([
    bucket.file(paths.imagePath).save(image, {
      contentType: 'image/jpeg',
      resumable: false,
    }),
    bucket.file(paths.thumbnailPath).save(thumbnail, {
      contentType: 'image/jpeg',
      resumable: false,
    }),
  ]);
}

/** Upload one additional segment object (long receipts). */
export async function uploadReceiptObject(
  path: string,
  image: Buffer,
  contentType = 'image/jpeg',
): Promise<void> {
  const dir = fsStorageDir();
  if (dir) {
    const { mkdir, writeFile } = await import('fs/promises');
    const { dirname, join } = await import('path');
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), image);
    return;
  }
  const bucket = await getBucket();
  await bucket.file(path).save(image, {
    contentType,
    resumable: false,
  });
}

export async function downloadReceiptImage(path: string): Promise<Buffer> {
  const dir = fsStorageDir();
  if (dir) {
    const { readFile } = await import('fs/promises');
    const { join } = await import('path');
    return readFile(join(dir, path));
  }
  const bucket = await getBucket();
  const [contents] = await bucket.file(path).download();
  return contents;
}

/** Compensating delete for the row-insert-failure path (plan 7.11). */
export async function deleteReceiptImages(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const dir = fsStorageDir();
  if (dir) {
    const { rm } = await import('fs/promises');
    const { join } = await import('path');
    await Promise.allSettled(
      paths.map((p) => rm(join(dir, p), { force: true })),
    );
    return;
  }
  const bucket = await getBucket();
  await Promise.allSettled(paths.map((p) => bucket.file(p).delete()));
}

/** Per-path outcome for the durable deletion outbox drain (Fix A). */
export interface StorageDeleteOutcome {
  path: string;
  ok: boolean;
  error?: string;
}

/**
 * Delete objects reporting per-path success, for the durable deletion outbox
 * drain (Fix A, 2026-06-21-receipt-storage-and-contribution-integrity.md). A
 * MISSING object counts as success - that is the desired end state, and it also
 * absorbs the case where the post-commit best-effort attempt already removed it.
 * Unlike deleteReceiptImages (fire-and-forget; allSettled swallows every error),
 * this reports genuine failures so the drain removes only confirmed rows and
 * retries the rest with backoff.
 */
export async function deleteStorageObjectsReporting(
  paths: string[],
): Promise<StorageDeleteOutcome[]> {
  if (paths.length === 0) return [];
  const dir = fsStorageDir();
  if (dir) {
    const { rm } = await import('fs/promises');
    const { join } = await import('path');
    return Promise.all(
      paths.map(async (p) => {
        try {
          await rm(join(dir, p), { force: true }); // force: missing = ok
          return { path: p, ok: true };
        } catch (error) {
          return {
            path: p,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
  }
  const bucket = await getBucket();
  return Promise.all(
    paths.map(async (p) => {
      try {
        await bucket.file(p).delete({ ignoreNotFound: true });
        return { path: p, ok: true };
      } catch (error) {
        return {
          path: p,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

/** List all receipt object paths for a budget prefix (orphan sweep). */
export async function listReceiptObjectPaths(
  prefix = 'receipts/',
): Promise<string[]> {
  const dir = fsStorageDir();
  if (dir) {
    const { readdir } = await import('fs/promises');
    const { join, relative } = await import('path');
    try {
      const entries = await readdir(join(dir, prefix), {
        recursive: true,
        withFileTypes: true,
      });
      return entries
        .filter((e) => e.isFile())
        .map((e) =>
          join(prefix, relative(join(dir, prefix), join(e.parentPath, e.name))),
        );
    } catch {
      return [];
    }
  }
  const bucket = await getBucket();
  const [files] = await bucket.getFiles({ prefix });
  return files.map((f) => f.name);
}
