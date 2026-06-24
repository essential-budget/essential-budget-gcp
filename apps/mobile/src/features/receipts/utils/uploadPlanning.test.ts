/**
 * Unit tests: receipt upload planning (Plan 4 Milestone A) - the per-receipt
 * upload payload and the batch-vs-individual decision that ReceiptsPage relies
 * on. This is the orchestration that decides what each capture source sends.
 */

import { describe, it, expect } from 'vitest';
import { buildReceiptUploadArgs, shouldUseBatchUpload } from './uploadPlanning';
import type { PreparedReceipt } from '../hooks/useReceiptCapture';

const img = (base64: string) => ({ base64, mimeType: 'image/jpeg' });

describe('buildReceiptUploadArgs', () => {
  it('a single image carries only the capture source', () => {
    const args = buildReceiptUploadArgs({ images: [img('A')], src: 'library' });
    expect(args).toEqual({
      imageBase64: 'A',
      mimeType: 'image/jpeg',
      additionalImagesBase64: undefined,
      extras: { src: 'library' },
    });
  });

  it('a small PDF carries pdfBase64 with the rendered first page, no segments', () => {
    const args = buildReceiptUploadArgs({
      images: [img('PAGE1')],
      src: 'file',
      pdfBase64: 'PDF',
    });
    expect(args?.imageBase64).toBe('PAGE1');
    expect(args?.extras).toEqual({ src: 'file', pdfBase64: 'PDF' });
    expect(args?.additionalImagesBase64).toBeUndefined();
  });

  it('an overlapping long receipt sends segments and no segmentMode', () => {
    const args = buildReceiptUploadArgs({
      images: [img('A'), img('B'), img('C')],
      src: 'camera',
    });
    expect(args?.additionalImagesBase64).toEqual(['B', 'C']);
    expect(args?.extras.segmentMode).toBeUndefined();
    expect(args?.extras.pdfBase64).toBeUndefined();
  });

  it('an oversized-PDF fallback sends distinct pages with segmentMode distinct, no pdfBase64', () => {
    const args = buildReceiptUploadArgs({
      images: [img('P1'), img('P2')],
      src: 'file',
      distinctPages: true,
    });
    expect(args?.additionalImagesBase64).toEqual(['P2']);
    expect(args?.extras).toEqual({ src: 'file', segmentMode: 'distinct' });
  });

  it('returns null when there are no images', () => {
    expect(buildReceiptUploadArgs({ images: [], src: 'file' })).toBeNull();
  });
});

describe('shouldUseBatchUpload', () => {
  const photo = (): PreparedReceipt => ({ images: [img('x')], src: 'library' });

  it('true for a large multi-select of single photos', () => {
    expect(shouldUseBatchUpload([photo(), photo(), photo()], 3)).toBe(true);
  });

  it('false below the threshold', () => {
    expect(shouldUseBatchUpload([photo(), photo()], 3)).toBe(false);
  });

  it('false when any receipt is a PDF', () => {
    const pdf: PreparedReceipt = {
      images: [img('p')],
      src: 'file',
      pdfBase64: 'PDF',
    };
    expect(shouldUseBatchUpload([photo(), photo(), pdf], 3)).toBe(false);
  });

  it('false when any receipt has multiple segments', () => {
    const multi: PreparedReceipt = {
      images: [img('a'), img('b')],
      src: 'camera',
    };
    expect(shouldUseBatchUpload([photo(), photo(), multi], 3)).toBe(false);
  });
});
