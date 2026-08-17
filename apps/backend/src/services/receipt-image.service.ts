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
import { toVerifiedGtin } from '@my-eb-app/shared';
import type { ReceiptPhotoProvenance } from '@my-eb-app/shared/schemas/budget-tracker';
import '../lib/firebase-admin'; // ensures the admin app is initialized
import type { RepositoryOptions } from '../repositories/base.repository';
import {
  createReceiptProductRecordRepository,
  type StoredProductPhoto,
} from '../repositories/receipt-product-record.repository';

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

/**
 * The pixel half of every upload: re-encode to JPEG, and derive the thumbnail
 * from the re-encoded bytes rather than from the raw ones.
 *
 * Factored out because a product photo (C.2) needs exactly this and NOT the two
 * hashes beside it: `sha256` and the dHash exist for receipt dedup (D8), which
 * a front-of-package photo has no equivalent of - its identity is the barcode,
 * and the object path already carries it. Copying the sharp pipeline into a
 * second function would have split the EXIF strip, the dimension cap and the
 * quality settings across two places that later diverge; calling
 * `processReceiptImage` and discarding the hashes would have paid for a
 * perceptual hash nothing reads.
 */
async function normalizeToJpegPair(
  rawUpload: Buffer,
): Promise<{ imageBuffer: Buffer; thumbnailBuffer: Buffer }> {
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

  return { imageBuffer, thumbnailBuffer };
}

export async function processReceiptImage(
  rawUpload: Buffer,
): Promise<ProcessedReceiptImage> {
  const sha256 = crypto.createHash('sha256').update(rawUpload).digest('hex');
  const { imageBuffer, thumbnailBuffer } = await normalizeToJpegPair(rawUpload);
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

// ===========================================================================
// The front-of-package photo (barcode identity milestone, slice C.2; R13, B6)
// ===========================================================================

/**
 * ONE PHOTO PER BARCODE PER OWNER, NEVER ONE PER PURCHASE (R13).
 *
 * The rule is enforced by the SHAPE of the path rather than by remembering to
 * check something. A front-of-package photograph is a picture of a trade item,
 * not a picture of a shopping trip: buying the same hummus every week produces
 * one package, photographed once. So the path is derived from the two things
 * that identify it - who took it, and which trade item it is - and from nothing
 * about the receipt, the line or the date. A second purchase of the same
 * product cannot address a second object, because there is no second address to
 * compute.
 *
 * WHO, THEN, IS THE OWNER OF THE OBJECT? The PERSON (B6). A photo belongs to
 * whoever took it and follows them into every budget they open; members of a
 * budget it was taken in see it because that budget's record row points at the
 * SAME path, not because a copy was made for them. Scoping the object to a
 * budget would force a fresh photo per budget, which is the flaw that killed
 * the first version of this rule, and it would also make "delete this person's
 * photos" (R15) a query rather than a prefix.
 *
 * A SEPARATE PREFIX, DELIBERATELY. `receipts/`, `recipes/` and `published/`
 * each have an orphan sweep that deletes anything under them failing that
 * tree's pattern (`receipt-maintenance.job.ts`), so a product photo filed under
 * `receipts/` would be deleted by the receipt sweep on its next run. `products/`
 * has no sweep pass yet: nothing deletes an object here except the account
 * deletion path, which is slice C.3's, and a sweep pass for this tree belongs
 * with it.
 */
const PRODUCT_PHOTO_PREFIX = 'products';

/**
 * The Storage object paths for one owner's photo of one trade item.
 *
 * THE GTIN IS VERIFIED HERE, not assumed. This is the only place in the app
 * that puts a value carried in a request payload into an object path, and a
 * path segment is the one context where a bad value stops being a wrong answer
 * and becomes a way to address somebody else's object. `toVerifiedGtin` leaves
 * only 14 digits, so nothing that reaches the filesystem or the bucket can
 * contain a separator, a traversal, or a spelling of another user's id. It also
 * settles the second, quieter failure: `049000028911` and `00049000028911` are
 * the same trade item, and deriving a path from the unpadded form would store a
 * second photo of the package already photographed.
 */
export function productPhotoPaths(
  pgUserId: string,
  gtin: string,
): { imagePath: string; thumbnailPath: string } {
  const verified = toVerifiedGtin(gtin);
  if (verified === null) {
    throw new Error(
      'A product photo path is derived from a check-digit-verified canonical GTIN',
    );
  }
  return {
    imagePath: `${PRODUCT_PHOTO_PREFIX}/${pgUserId}/${verified}.jpg`,
    thumbnailPath: `${PRODUCT_PHOTO_PREFIX}/${pgUserId}/${verified}_thumb.jpg`,
  };
}

/** Every object path holding this person's product photos (R15, for C.3). */
export function productPhotoPrefixForUser(pgUserId: string): string {
  return `${PRODUCT_PHOTO_PREFIX}/${pgUserId}/`;
}

/** What a scan has to hand before a photo can be filed against a trade item. */
export interface FrontOfPackagePhotoJob {
  /** The PostgreSQL user id. Never a Firebase UID. */
  pgUserId: string;
  /** The budget the scan was made in; decides what may be reused (B6). */
  budgetId: string;
  /** The GTIN a decoder read off the package (B1). */
  gtin: string;
  /** The captured photograph, absent when the client sent none (R11, B8). */
  rawUpload?: Buffer;
  /**
   * REPLACE the owner's photograph rather than reuse an existing one (photo-
   * first capture B.2; P4, D3). The capture flow photographs the front first
   * and the person confirms what was read, so a capture is a deliberate act
   * about THIS package and the bytes in hand supersede whatever the derived
   * path holds: the existing-photo lookup is skipped and the pair is written.
   * The barcode-only write (`rawUpload` absent) never sets this and still
   * inherits a household photograph (B6). Ignored without bytes to write.
   */
  replace?: boolean;
  /** Carries `firebaseUid` / `correlationId` to the repository read. */
  options?: RepositoryOptions;
}

/** The photo fact a scan should record, and whether this call wrote bytes. */
export interface StoredFrontOfPackagePhoto {
  /** Object path, to store in `receipt_product_records.photo_object_path`. */
  photo: string;
  /** Where the photo came from, for the row that is about to hold it (R1). */
  photoSrc: ReceiptPhotoProvenance;
  /**
   * True only when THIS call wrote bytes to storage. It is R13's counter: the
   * same product bought twice must produce exactly one `true`, and a caller
   * that never looks at it still cannot produce a second object, because the
   * path would be the same one.
   */
  uploaded: boolean;
}

/** The two collaborators this decision needs, and nothing else. */
export interface FrontOfPackagePhotoDeps {
  productRecords: (options?: RepositoryOptions) => {
    findStoredPhoto: (
      pgUserId: string,
      budgetId: string,
      gtin: string,
    ) => Promise<StoredProductPhoto | null>;
  };
  uploadPair: typeof uploadObjectPair;
}

/**
 * Injected so a test reaches every outcome without `mock.module`, which Bun
 * applies process-wide and which has leaked into later files in this suite
 * twice.
 *
 * BOTH DEFAULTS ARE BARE REFERENCES, never wrappers, which is why the
 * repository FACTORY is the collaborator rather than a composed lookup: a
 * wrapper here would be a line of real behaviour that no test with an injected
 * double ever executes, and it would be the line that decides where the answer
 * comes from. The composition lives in the function below instead, where the
 * tests drive it.
 *
 * The import direction was checked rather than assumed: the repositories reach
 * this module for its path helpers, and nothing this repository imports reaches
 * back here, so this is not a cycle.
 */
export const frontOfPackagePhotoDeps: FrontOfPackagePhotoDeps = {
  productRecords: createReceiptProductRecordRepository,
  uploadPair: uploadObjectPair,
};

/**
 * File the front-of-package photograph for a scanned trade item (R13; photo-
 * first capture B.2, P4/D3).
 *
 * TWO CALLERS, TWO RULES. The barcode-only write (`rawUpload` absent, or
 * present without `replace`) looks the EXISTING photo up before any bytes
 * move: the second purchase of a product re-uploads nothing, and a household
 * member inherits the photograph somebody else took (B6). A CAPTURE write
 * (`replace: true` with bytes) skips that lookup and writes the pair at the
 * derived path whatever it holds: the person photographed the front, saw what
 * was read and chose the line, so the bytes in hand supersede the old ones,
 * and this is how a barcode-side photograph stored by the first version of the
 * scan session gets fixed (D3). The path is the same either way, so a replaced
 * photograph changes bytes at one address and nothing else; the record's
 * `photoVer` (its `updated_at`) is what tells a client the address now serves
 * a different picture.
 *
 * WHOSE ROW ANSWERED DECIDES THE PROVENANCE, and only that:
 *
 *   - The caller's OWN row already holds it: its origin is returned unchanged.
 *     Re-recording a photo the person took must not relabel it as inherited.
 *   - Only the BUDGET's row holds it: this person inherits it, `remembered` -
 *     which is precisely the origin migration 136 admits beside `camera_read`.
 *   - Nobody holds it and the client captured one: `camera_read`.
 *
 * Returns null when there is nothing to record: no stored photo, and no
 * photograph in hand. That is the ordinary state of a scan made with no camera
 * (B8: a photo is the price of contributing, never a condition of using), and
 * the caller writes the record's other facts without touching the photo
 * columns.
 *
 * ORDER FOR THE CALLER: store, then record. The path is derived rather than
 * generated, so both orders are possible, and this one fails in the safer
 * direction - a failed record write leaves an unreferenced object under the
 * person's own prefix, while the reverse leaves a record pointing at a
 * photograph that does not exist.
 */
export async function storeFrontOfPackagePhoto(
  job: FrontOfPackagePhotoJob,
  deps: FrontOfPackagePhotoDeps = frontOfPackagePhotoDeps,
): Promise<StoredFrontOfPackagePhoto | null> {
  // A capture REPLACES (B.2, D3): the bytes in hand are what the person just
  // photographed and confirmed, so nothing already stored is consulted. The
  // "already photographed" short-circuit below is the barcode-only write's,
  // and the household inheritance with it.
  const replacing = job.replace === true && job.rawUpload !== undefined;
  if (!replacing) {
    const existing = await deps
      .productRecords(job.options)
      .findStoredPhoto(job.pgUserId, job.budgetId, job.gtin);
    if (existing !== null) {
      return {
        photo: existing.path,
        photoSrc: existing.mine ? existing.provenance : 'remembered',
        uploaded: false,
      };
    }
  }
  if (job.rawUpload === undefined) return null;

  const paths = productPhotoPaths(job.pgUserId, job.gtin);
  const { imageBuffer, thumbnailBuffer } = await normalizeToJpegPair(
    job.rawUpload,
  );
  await deps.uploadPair(paths, imageBuffer, thumbnailBuffer);
  return { photo: paths.imagePath, photoSrc: 'camera_read', uploaded: true };
}
