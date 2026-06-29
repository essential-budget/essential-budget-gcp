/**
 * Receipt capture sources + client preprocessing (receipt plan 1, 7.1
 * step 1): camera, photo library (multi-select = batch capture), file
 * picker, and electronic-receipt import (PDF, Plan 4) all feed the same
 * pipeline. Images are downscaled and converted to grayscale JPEG
 * (~300-500KB) before upload - receipts are monochrome, so grayscale costs
 * nothing in legibility and cuts vision tokens. A failed downscale falls back
 * to the original bytes; the backend re-encodes everything anyway.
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

/** Client page cap for an imported PDF (mirrors the server). */
export const MAX_RECEIPT_PDF_PAGES = 15;

export async function preprocessReceiptImage(
  base64: string,
  mimeType: string,
): Promise<CapturedReceiptImage> {
  // base64 inflates ~4/3 over raw bytes
  if (base64.length * 0.75 <= PREPROCESS_SKIP_BYTES) {
    return { base64, mimeType };
  }
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image decode failed'));
      img.src = `data:${mimeType};base64,${base64}`;
    });

    const scale = Math.min(
      1,
      CLIENT_MAX_DIMENSION / Math.max(img.width, img.height),
    );
    const width = Math.round(img.width * scale);
    const height = Math.round(img.height * scale);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    // Grayscale via filter where supported; fallback below handles the rest
    ctx.filter = 'grayscale(100%)';
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', CLIENT_JPEG_QUALITY);
    const processed = dataUrl.split(',')[1];
    if (!processed) throw new Error('Canvas encode failed');
    return { base64: processed, mimeType: 'image/jpeg' };
  } catch {
    // Upload the original; the backend normalizes every image regardless
    return { base64, mimeType };
  }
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
      return segments;
    },
    [useWebCamera, camera],
  );

  return { captureFromCamera, pickFromLibrary, pickFiles, captureLongReceipt };
}
