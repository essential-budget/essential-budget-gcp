/**
 * Receipt capture sources + client preprocessing (receipt plan 1, 7.1
 * step 1): camera, photo library (multi-select = batch capture), file
 * picker, and electronic-receipt import (PDF, Plan 4) all feed the same
 * pipeline. Images are downscaled and converted to grayscale JPEG
 * (~300-500KB) before upload - receipts are monochrome, so grayscale costs
 * nothing in legibility and cuts vision tokens. A failed downscale falls back
 * to the original bytes; the backend re-encodes everything anyway.
 *
 * Barcode scanning shares the same web camera: `scanBarcodes` opens ONE scan
 * session and resolves the verified GTINs read while it stayed open, each with
 * the front-of-package photograph where the session asked for one. It asks only
 * where the caller's `needsFrontPhoto` says the trade item is new (R11); a
 * product the scanner can already see is decode only, and then this mode
 * captures no photograph at all.
 *
 * A PDF (an emailed/electronic receipt) is parsed natively by the model for
 * lossless text extraction: prepareReceiptForUpload renders its first page for
 * the display image + dedup and carries the original document. An oversized
 * PDF (almost always a scanned image) rasterizes up to 3 pages and rides the
 * image track instead - see Plan 4, section 8.
 */

import { useCallback } from 'react';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { useReceiptCamera } from '../components/ReceiptCameraProvider';
import { decodeBase64Image } from '../utils/analysisFrame';
import type { ScannedPackage } from '../components/ReceiptCameraModal';

export interface CapturedReceiptImage {
  base64: string;
  mimeType: string;
}

/** How a receipt entered the app; mirrors the backend capture_method enum. */
export type ReceiptCaptureSource = 'camera' | 'library' | 'file' | 'share';

/**
 * One receipt to upload, normalized across every capture source. `images` is
 * the primary image plus any segments (long-receipt overlapping photos, or
 * rasterized distinct PDF pages); `pdfBase64` is present for a small native
 * PDF whose document is sent to the model; `distinctPages` marks `images` as
 * non-overlapping pages (the oversized-PDF fallback).
 */
export interface PreparedReceipt {
  images: CapturedReceiptImage[];
  src: ReceiptCaptureSource;
  pdfBase64?: string;
  distinctPages?: boolean;
}

/** Longest edge after client downscale; plenty for thermal print OCR. */
const CLIENT_MAX_DIMENSION = 1600;
const CLIENT_JPEG_QUALITY = 0.82;

/** Files at or below this size skip client re-encoding: they are already
 * cheap to upload, the backend normalizes every image anyway, and keeping
 * the original bytes lets exact-file dedup (sha256) recognize re-picked
 * files byte-for-byte. */
const PREPROCESS_SKIP_BYTES = 200 * 1024;

/** Maximum photos of one long receipt (matches the backend cap). */
export const MAX_LONG_RECEIPT_PARTS = 3;

/** Combined base64 budget for one upload: matches the server's refine and
 * keeps the request under the 2MB body-size middleware cap. A PDF whose
 * document + rendered first page exceed this rasterizes instead. */
export const RECEIPT_UPLOAD_COMBINED_LIMIT = 1_900_000;

/** Per additional (long-receipt / distinct-page) image budget: mirrors the
 * server's additionalImagesBase64 item cap, which is deliberately LOWER than
 * the primary image cap so several segments still fit the combined budget. A
 * long-receipt segment is the same kind of photo as the primary, so a dense one
 * can exceed this even when it would have been fine as a single scan - the fit
 * step below re-compresses to keep every segment under it. */
export const RECEIPT_ADDITIONAL_IMAGE_LIMIT = 1_200_000;

/** Client page cap for an imported PDF (mirrors the server). */
export const MAX_RECEIPT_PDF_PAGES = 15;

/**
 * Decode a base64 image and re-encode it as a downscaled grayscale JPEG at the
 * given longest-edge budget and quality. Throws on any decode/encode failure so
 * callers can fall back to the original bytes.
 */
async function encodeGrayscaleJpeg(
  base64: string,
  mimeType: string,
  maxDimension: number,
  quality: number,
): Promise<CapturedReceiptImage> {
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
  ctx.filter = 'grayscale(100%)';
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const processed = dataUrl.split(',')[1];
  if (!processed) throw new Error('Canvas encode failed');
  return { base64: processed, mimeType: 'image/jpeg' };
}

export async function preprocessReceiptImage(
  base64: string,
  mimeType: string,
): Promise<CapturedReceiptImage> {
  // base64 inflates ~4/3 over raw bytes
  if (base64.length * 0.75 <= PREPROCESS_SKIP_BYTES) {
    return { base64, mimeType };
  }
  try {
    return await encodeGrayscaleJpeg(
      base64,
      mimeType,
      CLIENT_MAX_DIMENSION,
      CLIENT_JPEG_QUALITY,
    );
  } catch {
    // Upload the original; the backend normalizes every image regardless
    return { base64, mimeType };
  }
}

/** Combined base64 length of a set of segments - the exact quantity the server
 * caps at RECEIPT_UPLOAD_COMBINED_LIMIT for one upload. */
export function combinedBase64Length(segments: CapturedReceiptImage[]): number {
  return segments.reduce((sum, segment) => sum + segment.base64.length, 0);
}

/** True when a captured long receipt satisfies BOTH server caps: the combined
 * budget and the per-additional-image budget (the primary image only faces the
 * roomier primary cap, which the combined cap already implies). Exported so the
 * upload site can gate on the SAME predicate the fitter targets - a best-effort
 * fit can still leave a segment over the per-item cap, which the combined-only
 * check would miss and the server would then reject. */
export function segmentsFitUploadCaps(
  segments: CapturedReceiptImage[],
): boolean {
  return (
    combinedBase64Length(segments) <= RECEIPT_UPLOAD_COMBINED_LIMIT &&
    segments
      .slice(1)
      .every((s) => s.base64.length <= RECEIPT_ADDITIONAL_IMAGE_LIMIT)
  );
}

/** Progressively smaller longest-edge/quality steps used to re-fit an oversized
 * long-receipt capture. The first capture is already CLIENT_MAX_DIMENSION @
 * CLIENT_JPEG_QUALITY; these shrink every segment further until it fits. */
const LONG_RECEIPT_REFIT_STEPS: ReadonlyArray<{
  maxDimension: number;
  quality: number;
}> = [
  { maxDimension: 1400, quality: 0.72 },
  { maxDimension: 1200, quality: 0.64 },
  { maxDimension: 1000, quality: 0.56 },
];

/**
 * Keep a long receipt's combined segments under the server's upload caps
 * (RECEIPT_UPLOAD_COMBINED_LIMIT and the per-additional-image cap). Overlapping
 * photos of a long, text-dense receipt can each be large; without this guard the
 * whole upload is rejected server-side AFTER the user finishes capturing - the
 * receipt is never created and the only signal is a generic "Invalid input".
 * Re-encodes EVERY segment at progressively smaller dimension/quality until it
 * fits, mirroring the client-side cap the PDF path already enforces. A no-op for
 * a single image or a capture that already fits. Returns the best-effort
 * smallest set if even the last step cannot fit (pathological for 2-3 photos);
 * the caller surfaces a clear message rather than firing a doomed upload.
 */
export async function fitLongReceiptSegments(
  segments: CapturedReceiptImage[],
  encode: (
    base64: string,
    mimeType: string,
    maxDimension: number,
    quality: number,
  ) => Promise<CapturedReceiptImage> = encodeGrayscaleJpeg,
): Promise<CapturedReceiptImage[]> {
  if (segments.length <= 1 || segmentsFitUploadCaps(segments)) {
    return segments;
  }
  let current = segments;
  for (const step of LONG_RECEIPT_REFIT_STEPS) {
    try {
      current = await Promise.all(
        segments.map((segment) =>
          encode(
            segment.base64,
            segment.mimeType,
            step.maxDimension,
            step.quality,
          ),
        ),
      );
    } catch {
      // A re-encode failed (decode/canvas unavailable): keep the last good set.
      break;
    }
    if (segmentsFitUploadCaps(current)) break;
  }
  return current;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

async function fileToBase64(file: File): Promise<CapturedReceiptImage> {
  const dataUrl = await readDataUrl(file);
  const [prefix, base64] = dataUrl.split(',');
  const mimeType = prefix.match(/data:([^;]+)/)?.[1] ?? 'image/jpeg';
  return preprocessReceiptImage(base64, mimeType);
}

/** Raw base64 of a file's bytes (no image re-encoding); used for the PDF
 * document the model parses. */
async function fileToRawBase64(file: File): Promise<string> {
  const dataUrl = await readDataUrl(file);
  return dataUrl.split(',')[1] ?? '';
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isPdfFile(file: File): boolean {
  return (
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  );
}

/**
 * Normalize one picked/shared file into a PreparedReceipt (the single routing
 * point shared by the in-app picker and, later, the OS share handler). An
 * image becomes a one-image receipt; a PDF becomes a document upload when it
 * fits the combined cap, otherwise an up-to-3-page rasterized image upload.
 * Returns null when the file cannot be used (unreadable, or a PDF over the
 * page cap).
 */
export async function prepareReceiptForUpload(
  file: File,
  src: ReceiptCaptureSource,
): Promise<PreparedReceipt | null> {
  if (!isPdfFile(file)) {
    try {
      return { images: [await fileToBase64(file)], src };
    } catch {
      return null;
    }
  }

  try {
    const pdfBase64 = await fileToRawBase64(file);
    if (!pdfBase64) return null;
    const { openPdf } = await import('../utils/renderPdf');
    const pdf = await openPdf(base64ToBytes(pdfBase64));
    try {
      if (pdf.numPages < 1 || pdf.numPages > MAX_RECEIPT_PDF_PAGES) {
        return null;
      }
      const firstPage = await pdf.renderPage(1);
      // Document path when the PDF + rendered first page fit the combined cap
      // (true for virtually every native-text receipt). Otherwise rasterize up
      // to MAX_LONG_RECEIPT_PARTS pages and ride the image track.
      if (
        pdfBase64.length + firstPage.base64.length <=
        RECEIPT_UPLOAD_COMBINED_LIMIT
      ) {
        return { images: [firstPage], pdfBase64, src };
      }
      const images = [firstPage];
      const maxPages = Math.min(MAX_LONG_RECEIPT_PARTS, pdf.numPages);
      for (let n = 2; n <= maxPages; n++) {
        images.push(await pdf.renderPage(n));
      }
      return { images, src, distinctPages: images.length > 1 };
    } finally {
      await pdf.destroy();
    }
  } catch (error) {
    console.error('[Receipt] PDF import preparation failed:', error);
    return null;
  }
}

/**
 * Normalize a set of picked or dropped files into upload-ready receipts. The
 * single point shared by the in-app file picker and the desktop drag-and-drop
 * drop zones, so both handle images, native PDFs, oversized (rasterized) PDFs,
 * and unreadable files identically. Unreadable files and over-page-cap PDFs are
 * skipped rather than failing the whole batch.
 */
export async function prepareReceiptFiles(
  files: Iterable<File>,
  src: ReceiptCaptureSource = 'file',
): Promise<PreparedReceipt[]> {
  const prepared: PreparedReceipt[] = [];
  for (const file of files) {
    const result = await prepareReceiptForUpload(file, src);
    if (result) prepared.push(result);
  }
  return prepared;
}

export function useReceiptCapture() {
  // Web/PWA: the custom camera (sharp ImageCapture still + tap-to-focus + a
  // pinch-zoom verify step). Null on native or without the provider.
  const camera = useReceiptCamera();
  const useWebCamera = !Capacitor.isNativePlatform() && camera !== null;

  /** Custom camera on the web, the system camera (sharp, own focus UI) on native. */
  const captureFromCamera = useCallback(async (): Promise<
    CapturedReceiptImage[]
  > => {
    if (useWebCamera && camera) {
      const still = await camera.openCamera();
      if (!still) return [];
      return [await preprocessReceiptImage(still.base64, still.mimeType)];
    }
    const photo = await Camera.getPhoto({
      source: CameraSource.Camera,
      resultType: CameraResultType.Base64,
      quality: 90,
      correctOrientation: true,
    });
    if (!photo.base64String) return [];
    return [
      await preprocessReceiptImage(
        photo.base64String,
        `image/${photo.format === 'png' ? 'png' : 'jpeg'}`,
      ),
    ];
  }, [useWebCamera, camera]);

  /**
   * File picker (web/desktop; screenshots, saved photos, and emailed PDFs).
   * Each selected file becomes its own PreparedReceipt; unreadable files and
   * over-cap PDFs are skipped.
   */
  const pickFiles = useCallback(
    async (src: ReceiptCaptureSource = 'file'): Promise<PreparedReceipt[]> => {
      return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept =
          'image/jpeg,image/png,image/webp,image/heic,application/pdf';
        input.multiple = true; // multi-select IS the batch flow
        input.onchange = () => {
          void prepareReceiptFiles([...(input.files ?? [])], src).then(resolve);
        };
        // Cancel produces no change event; resolve empty on focus return
        input.oncancel = () => resolve([]);
        input.click();
      });
    },
    [],
  );

  /** Photo library, multi-select (batch capture, plan 7.1). */
  const pickFromLibrary = useCallback(async (): Promise<PreparedReceipt[]> => {
    if (Capacitor.isNativePlatform()) {
      const result = await Camera.pickImages({ quality: 90 });
      const prepared: PreparedReceipt[] = [];
      for (const photo of result.photos) {
        if (!photo.webPath) continue;
        try {
          const blob = await (await fetch(photo.webPath)).blob();
          const image = await fileToBase64(
            new File([blob], 'receipt', { type: blob.type || 'image/jpeg' }),
          );
          prepared.push({ images: [image], src: 'library' });
        } catch {
          // Skip unreadable photo; the rest of the batch proceeds
        }
      }
      return prepared;
    }
    return pickFiles('library');
  }, [pickFiles]);

  /**
   * Long receipt: several overlapping photos of ONE receipt, top to
   * bottom (max 3). The caller loops the camera; the user confirms each
   * additional part. Segments are downscaled harder than single shots so
   * the combined upload stays under the request cap.
   *
   * Each part opens the SAME single-mode web camera (openCamera), so the web
   * review's optional crop is offered per part; a part cropped too tightly can
   * lose the overlap the model needs to stitch the parts, so the crop UI keeps a
   * "keep the overlap in the box" hint. Native parts use the system camera and are
   * not cropped yet (2026-07-08-native-receipt-crop-slice-plan.md).
   */
  const captureLongReceipt = useCallback(
    async (
      confirmAnotherPart: () => Promise<boolean>,
    ): Promise<CapturedReceiptImage[]> => {
      const segments: CapturedReceiptImage[] = [];
      for (let part = 1; part <= MAX_LONG_RECEIPT_PARTS; part++) {
        if (useWebCamera && camera) {
          const still = await camera.openCamera();
          if (!still) break; // user cancelled; keep what we have
          segments.push(
            await preprocessReceiptImage(still.base64, still.mimeType),
          );
        } else {
          try {
            const photo = await Camera.getPhoto({
              source: CameraSource.Camera,
              resultType: CameraResultType.Base64,
              quality: 80,
              correctOrientation: true,
            });
            if (!photo.base64String) break;
            segments.push(
              await preprocessReceiptImage(
                photo.base64String,
                `image/${photo.format === 'png' ? 'png' : 'jpeg'}`,
              ),
            );
          } catch {
            break; // user cancelled the camera; keep what we have
          }
        }
        if (part < MAX_LONG_RECEIPT_PARTS && !(await confirmAnotherPart())) {
          break;
        }
      }
      // Downscale the segments hard enough to fit the server's combined + per
      // segment upload caps, so a dense multi-photo receipt actually uploads
      // instead of being rejected after all the capturing is done.
      return fitLongReceiptSegments(segments);
    },
    [useWebCamera, camera],
  );

  /**
   * Long receipt via a continuous top-to-bottom sweep (web-camera prototype):
   * the camera auto-captures gated overlapping segments in one session. Fed to
   * the same overlap-merge as the manual flow and downscaled to fit the upload
   * caps. Returns [] with no web camera (native falls back to manual) or when
   * the sweep is cancelled.
   *
   * Unlike the manual several-photos flow, sweep never enters the review/crop
   * phase (it auto-captures straight to onSweepResult), so sweep segments are
   * uploaded uncropped. Adding crop here would fight the automatic capture cadence.
   */
  const captureLongReceiptSweep = useCallback(async (): Promise<
    CapturedReceiptImage[]
  > => {
    if (!(useWebCamera && camera)) return [];
    const stills = await camera.openSweep();
    if (!stills || stills.length === 0) return [];
    return fitLongReceiptSegments(stills);
  }, [useWebCamera, camera]);

  /**
   * The barcode scan session (barcode identity B.3, R9): ONE camera, held open
   * while the user scans as many packages as they have, resolving every
   * verified GTIN read in it.
   *
   * Web camera only, and that is the whole story on this platform: the
   * milestone ships no native scanning plugin, so a native build has nothing
   * to open and gets an empty list rather than a system camera that would
   * photograph a package it cannot decode. `canScan` is what a caller gates
   * its Scan action on, so the action is simply absent where the session
   * cannot run.
   */
  const scanBarcodes = useCallback(
    async (
      needsFrontPhoto?: (gtin: string) => Promise<boolean>,
    ): Promise<ScannedPackage[]> => {
      if (!(useWebCamera && camera)) return [];
      return (await camera.openScanSession(needsFrontPhoto)) ?? [];
    },
    [useWebCamera, camera],
  );

  return {
    captureFromCamera,
    pickFromLibrary,
    pickFiles,
    captureLongReceipt,
    captureLongReceiptSweep,
    scanBarcodes,
    /** Whether the sweep flow is available (custom web camera present). */
    canSweep: useWebCamera && camera !== null,
    /** Whether a barcode scan session can run. `useWebCamera` IS that
     * predicate (not native, and a provider is mounted), so it is read rather
     * than spelled out a second time. */
    canScan: useWebCamera,
  };
}
