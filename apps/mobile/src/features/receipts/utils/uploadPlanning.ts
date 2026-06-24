/**
 * Pure planning helpers for receipt upload (Plan 4 Milestone A). Extracted from
 * ReceiptsPage so the per-receipt upload shape and the batch-vs-individual
 * decision are unit-testable without rendering the page.
 */
import type { PreparedReceipt } from '../hooks/useReceiptCapture';

export interface ReceiptUploadArgs {
  imageBase64: string;
  mimeType: string;
  additionalImagesBase64?: string[];
  extras: {
    src: PreparedReceipt['src'];
    pdfBase64?: string;
    segmentMode?: 'distinct';
  };
}

/**
 * Build the receiptApiService.upload() payload for one prepared receipt: the
 * primary image, any segment images, and the electronic-receipt extras (the
 * capture source, the PDF document, and the distinct-pages marker for the
 * oversized-PDF fallback). Returns null when the receipt has no image.
 */
export function buildReceiptUploadArgs(
  receipt: PreparedReceipt,
): ReceiptUploadArgs | null {
  const [first, ...rest] = receipt.images;
  if (!first) return null;
  return {
    imageBase64: first.base64,
    mimeType: first.mimeType,
    additionalImagesBase64: rest.length
      ? rest.map((segment) => segment.base64)
      : undefined,
    extras: {
      src: receipt.src,
      ...(receipt.pdfBase64 ? { pdfBase64: receipt.pdfBase64 } : {}),
      ...(receipt.distinctPages ? { segmentMode: 'distinct' as const } : {}),
    },
  };
}

/**
 * Whether a set of prepared receipts should enter the bulk-backfill flow: only
 * a large multi-select of plain single-image photos. A PDF, or any receipt with
 * more than one image, always uploads individually (the batch path is
 * image-only and one-per-file).
 */
export function shouldUseBatchUpload(
  prepared: PreparedReceipt[],
  minFiles: number,
): boolean {
  const allSimpleImages = prepared.every(
    (receipt) => !receipt.pdfBase64 && receipt.images.length === 1,
  );
  return allSimpleImages && prepared.length >= minFiles;
}
