// @vitest-environment jsdom
/**
 * Unit tests: prepareReceiptForUpload (Plan 4 Milestone A) - the shared routing
 * helper that turns a picked/shared file into a PreparedReceipt: an image, a
 * small PDF sent as a document, or an oversized PDF rasterized through the
 * image track. The pdfjs render util is mocked.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import {
  prepareReceiptForUpload,
  RECEIPT_UPLOAD_COMBINED_LIMIT,
} from './useReceiptCapture';

vi.mock('../utils/renderPdf', () => ({ openPdf: vi.fn() }));
import { openPdf } from '../utils/renderPdf';

const destroy = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  destroy.mockResolvedValue(undefined);
});

function imageFile(): File {
  return new File([new Uint8Array([137, 80, 78, 71])], 'r.png', {
    type: 'image/png',
  });
}
function pdfFile(): File {
  return new File([new Uint8Array([37, 80, 68, 70, 45])], 'r.pdf', {
    type: 'application/pdf',
  });
}

describe('prepareReceiptForUpload', () => {
  it('routes an image to a single-image receipt tagged with the source', async () => {
    const result = await prepareReceiptForUpload(imageFile(), 'file');
    expect(result).not.toBeNull();
    expect(result!.src).toBe('file');
    expect(result!.images).toHaveLength(1);
    expect(result!.pdfBase64).toBeUndefined();
  });

  it('routes a small PDF to the document path (pdf + rendered first page)', async () => {
    (openPdf as Mock).mockResolvedValue({
      numPages: 1,
      renderPage: vi
        .fn()
        .mockResolvedValue({ base64: 'PAGE1', mimeType: 'image/jpeg' }),
      destroy,
    });
    const result = await prepareReceiptForUpload(pdfFile(), 'file');
    expect(result).not.toBeNull();
    expect(result!.pdfBase64).toBeDefined();
    expect(result!.images).toHaveLength(1);
    expect(result!.images[0].base64).toBe('PAGE1');
    expect(result!.distinctPages).toBeUndefined();
    expect(destroy).toHaveBeenCalled();
  });

  it('rasterizes an oversized multi-page PDF through the image track', async () => {
    const huge = 'x'.repeat(RECEIPT_UPLOAD_COMBINED_LIMIT + 1);
    (openPdf as Mock).mockResolvedValue({
      numPages: 2,
      renderPage: vi
        .fn()
        .mockResolvedValueOnce({ base64: huge, mimeType: 'image/jpeg' })
        .mockResolvedValueOnce({ base64: 'PAGE2', mimeType: 'image/jpeg' }),
      destroy,
    });
    const result = await prepareReceiptForUpload(pdfFile(), 'share');
    expect(result).not.toBeNull();
    expect(result!.pdfBase64).toBeUndefined();
    expect(result!.distinctPages).toBe(true);
    expect(result!.images).toHaveLength(2);
    expect(result!.src).toBe('share');
  });

  it('rejects a PDF over the page cap', async () => {
    (openPdf as Mock).mockResolvedValue({
      numPages: 999,
      renderPage: vi.fn(),
      destroy,
    });
    const result = await prepareReceiptForUpload(pdfFile(), 'file');
    expect(result).toBeNull();
    expect(destroy).toHaveBeenCalled();
  });
});
