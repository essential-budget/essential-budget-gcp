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

/**
 * Storage I/O moved to `object-storage.service.ts` (recipe photos plan, slice
 * P.3a). None of it ever inspected a path, so recipe photos needed the same six
 * operations and copying them would have split future fixes across two copies.
 *
 * These wrappers keep the receipt-era names working, so no receipt caller
 * changed when the code moved. New callers should import the neutral names from
 * `object-storage.service.ts` directly.
 *
 * THEY ARE FUNCTIONS, NOT `export { x as y } from`, and that is load-bearing.
 * `receipt-tax-report.zip.test.ts` calls `mock.module` on THIS module, and Bun
 * applies that process-wide. With a re-export, the mock followed the re-export
 * edge and replaced the binding in `object-storage.service` too, so every later
 * test file in the run got the tax-report double when it asked the neutral
 * module for `downloadObject`. Two tests failed only in a full-suite run and
 * passed in isolation, which is the signature of exactly that. A wrapper owns a
 * local binding, so the mock stops here.
 */
import {
  uploadObjectPair,
  uploadObject,
  downloadObject,
  deleteObjects,
  deleteObjectsReporting,
  listObjectPaths,
} from './object-storage.service';

export type { StorageDeleteOutcome } from './object-storage.service';

export async function uploadReceiptImages(
  paths: { imagePath: string; thumbnailPath: string },
  image: Buffer,
  thumbnail: Buffer,
): Promise<void> {
  return uploadObjectPair(paths, image, thumbnail);
}

/** Upload one additional segment object (long receipts). */
export async function uploadReceiptObject(
  path: string,
  image: Buffer,
  contentType = 'image/jpeg',
): Promise<void> {
  return uploadObject(path, image, contentType);
}

export async function downloadReceiptImage(path: string): Promise<Buffer> {
  return downloadObject(path);
}

/** Compensating delete for the row-insert-failure path (plan 7.11). */
export async function deleteReceiptImages(paths: string[]): Promise<void> {
  return deleteObjects(paths);
}

export async function deleteStorageObjectsReporting(
  paths: string[],
): Promise<import('./object-storage.service').StorageDeleteOutcome[]> {
  return deleteObjectsReporting(paths);
}

/**
 * List all receipt object paths (orphan sweep). The `receipts/` default lives
 * here rather than in the neutral module: the sweep deletes anything under a
 * scanned prefix that fails its pattern, so a defaulted prefix down there would
 * let a future caller sweep the wrong tree by omitting an argument.
 */
export async function listReceiptObjectPaths(
  prefix = 'receipts/',
): Promise<string[]> {
  return listObjectPaths(prefix);
}
