/**
 * Unit tests: buildReceiptParseJobSource (Plan 4 Milestone A) - the route's
 * selection of parse-job source fields: a PDF carries the document; an image
 * upload carries the bytes, segments, and the distinct-pages marker for the
 * oversized-PDF fallback. Pure, so no route module or storage is loaded.
 */

import { describe, it, expect } from 'bun:test';
import { buildReceiptParseJobSource } from '../receipt-upload.helpers';

const base = {
  pdfBase64: 'PDF',
  pdfPath: 'receipts/b/r.pdf',
  imageBase64: 'IMG',
  additionalImagesBase64: ['S2'],
  additionalImagePaths: ['receipts/b/r_seg2.jpg'],
};

describe('buildReceiptParseJobSource', () => {
  it('a PDF carries the document fields only', () => {
    expect(buildReceiptParseJobSource({ ...base, isPdf: true })).toEqual({
      pdfBase64: 'PDF',
      pdfPath: 'receipts/b/r.pdf',
    });
  });

  it('an image carries bytes + segments and no pageMode by default', () => {
    expect(buildReceiptParseJobSource({ ...base, isPdf: false })).toEqual({
      imageBase64: 'IMG',
      additionalImagesBase64: ['S2'],
      additionalImagePaths: ['receipts/b/r_seg2.jpg'],
    });
  });

  it('an oversized-PDF fallback sets pageMode distinct', () => {
    const fields = buildReceiptParseJobSource({
      ...base,
      isPdf: false,
      segmentMode: 'distinct',
    });
    expect(fields.pageMode).toBe('distinct');
  });

  it('overlap segmentMode does not set pageMode', () => {
    const fields = buildReceiptParseJobSource({
      ...base,
      isPdf: false,
      segmentMode: 'overlap',
    });
    expect(fields.pageMode).toBeUndefined();
  });
});
