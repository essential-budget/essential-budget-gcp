/**
 * Unit tests: electronic-receipt PDF handling (Plan 4 Milestone A) - PDF
 * validation, the PDF-vs-image split in processReceiptPdf (sha over the PDF
 * bytes, display/thumbnail/phash from the rendered page), and the storage path.
 */

import { describe, it, expect } from 'bun:test';
import crypto from 'crypto';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import {
  validateReceiptPdf,
  processReceiptPdf,
  receiptPdfPath,
  MAX_RECEIPT_PDF_PAGES,
} from '../receipt-image.service';

async function makePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([200, 300]);
  return Buffer.from(await doc.save());
}

async function jpeg(): Promise<Buffer> {
  return sharp({
    create: {
      width: 120,
      height: 160,
      channels: 3,
      background: { r: 200, g: 200, b: 200 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('validateReceiptPdf', () => {
  it('rejects a non-PDF buffer (bad magic bytes)', async () => {
    const result = await validateReceiptPdf(Buffer.from('not a pdf at all'));
    expect(result.ok).toBe(false);
  });

  it('accepts a small valid PDF and reports the page count', async () => {
    const result = await validateReceiptPdf(await makePdf(2));
    expect(result).toEqual({ ok: true, pages: 2 });
  });

  it('rejects a PDF over the page cap', async () => {
    const result = await validateReceiptPdf(
      await makePdf(MAX_RECEIPT_PDF_PAGES + 1),
    );
    expect(result.ok).toBe(false);
  });
});

describe('processReceiptPdf', () => {
  it('hashes the PDF bytes for exact dedup, not the rendered image', async () => {
    const pdf = await makePdf(1);
    const rendered = await jpeg();
    const processed = await processReceiptPdf(pdf, rendered);

    const pdfSha = crypto.createHash('sha256').update(pdf).digest('hex');
    expect(processed.sha256).toBe(pdfSha);
    // The original PDF is carried through for storage + parse; the display
    // image, thumbnail and perceptual hash come from the rendered page.
    expect(processed.pdfBuffer).toBe(pdf);
    expect(processed.imageBuffer.length).toBeGreaterThan(0);
    expect(processed.thumbnailBuffer.length).toBeGreaterThan(0);
    expect(processed.phash).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('receiptPdfPath', () => {
  it('is the .pdf object under the receipt prefix', () => {
    expect(receiptPdfPath('b1', 'r1')).toBe('receipts/b1/r1.pdf');
  });
});
