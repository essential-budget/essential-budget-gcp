/**
 * Pure helpers for the receipt upload route (Plan 4 Milestone A). Kept separate
 * from the route so the PDF-vs-image parse-job selection is unit-testable
 * without loading the route module or mocking its collaborators.
 */
import type { ReceiptParseJob } from '../services/receipt-parse.service';

/**
 * The source fields of the parse job for an upload. A PDF document carries
 * pdfBase64 + pdfPath (sent to the model as a document); an image upload carries
 * the rendered/photo bytes, any long-receipt segments, and the distinct-pages
 * marker for the oversized-PDF rasterization fallback.
 */
export function buildReceiptParseJobSource(opts: {
  isPdf: boolean;
  pdfBase64: string;
  pdfPath: string;
  imageBase64: string;
  additionalImagesBase64: string[];
  additionalImagePaths: string[];
  segmentMode?: 'overlap' | 'distinct';
}): Partial<ReceiptParseJob> {
  if (opts.isPdf) {
    return { pdfBase64: opts.pdfBase64, pdfPath: opts.pdfPath };
  }
  return {
    imageBase64: opts.imageBase64,
    additionalImagesBase64: opts.additionalImagesBase64,
    additionalImagePaths: opts.additionalImagePaths,
    ...(opts.segmentMode === 'distinct'
      ? { pageMode: 'distinct' as const }
      : {}),
  };
}
