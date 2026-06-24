/**
 * Unit tests: resolveParseSource (Plan 4 Milestone A) - chooses the parse
 * source from a job and downloads from storage only on the retry path. The
 * downloader is injected, so no Storage is touched.
 */

import { describe, it, expect } from 'bun:test';
import {
  resolveParseSource,
  type ReceiptParseJob,
} from '../receipt-parse.service';

function makeJob(overrides: Partial<ReceiptParseJob>): ReceiptParseJob {
  return {
    receiptId: 'r',
    budgetId: 'b',
    pgUserId: 'u',
    firebaseUid: 'f',
    imagePath: 'receipts/b/r.jpg',
    imageSha256: 'sha',
    ...overrides,
  };
}

const noDownload = async (): Promise<Buffer> => {
  throw new Error('download should not be called for inline bytes');
};

describe('resolveParseSource', () => {
  it('uses an inline PDF without downloading', async () => {
    const source = await resolveParseSource(
      makeJob({ pdfBase64: 'PDFB64' }),
      noDownload,
    );
    expect(source).toEqual({ kind: 'pdf', pdfBase64: 'PDFB64' });
  });

  it('downloads the PDF from pdfPath on retry', async () => {
    const calls: string[] = [];
    const download = async (path: string): Promise<Buffer> => {
      calls.push(path);
      return Buffer.from('PDFBYTES');
    };
    const source = await resolveParseSource(
      makeJob({ pdfPath: 'receipts/b/r.pdf' }),
      download,
    );
    expect(calls).toEqual(['receipts/b/r.pdf']);
    expect(source).toEqual({
      kind: 'pdf',
      pdfBase64: Buffer.from('PDFBYTES').toString('base64'),
    });
  });

  it('uses inline image bytes and marks distinct pages from pageMode', async () => {
    const source = await resolveParseSource(
      makeJob({
        imageBase64: 'IMG',
        additionalImagesBase64: ['SEG'],
        pageMode: 'distinct',
      }),
      noDownload,
    );
    expect(source).toEqual({
      kind: 'image',
      imageBase64: 'IMG',
      additionalImagesBase64: ['SEG'],
      distinctPages: true,
    });
  });

  it('downloads the image and segments from their paths on retry', async () => {
    const calls: string[] = [];
    const download = async (path: string): Promise<Buffer> => {
      calls.push(path);
      return Buffer.from(path.endsWith('r.jpg') ? 'MAIN' : 'SEG2');
    };
    const source = await resolveParseSource(
      makeJob({
        imagePath: 'receipts/b/r.jpg',
        additionalImagePaths: ['receipts/b/r_seg2.jpg'],
      }),
      download,
    );
    expect(calls).toEqual(['receipts/b/r.jpg', 'receipts/b/r_seg2.jpg']);
    expect(source.kind).toBe('image');
    if (source.kind === 'image') {
      expect(source.imageBase64).toBe(Buffer.from('MAIN').toString('base64'));
      expect(source.additionalImagesBase64).toEqual([
        Buffer.from('SEG2').toString('base64'),
      ]);
      expect(source.distinctPages).toBe(false);
    }
  });
});
