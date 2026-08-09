/**
 * Unit tests: preprocessReceiptImage's re-encode path (the shared
 * decodeBase64Image seam extracted for the P2 quality pre-check). Small files
 * skip re-encoding (covered in prepareReceiptForUpload.test.ts); here a
 * large capture drives the real downscale-to-grayscale-JPEG flow against
 * stubbed browser primitives, plus the fall-back-to-original on a failed
 * decode.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { preprocessReceiptImage } from './useReceiptCapture';

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  width = 3200;
  height = 1600;
  set src(value: string) {
    queueMicrotask(() => {
      if (value.includes('%%')) this.onerror?.();
      else this.onload?.();
    });
  }
}

const drawImage = vi.fn();
const fakeCtx: { filter: string; drawImage: typeof drawImage } = {
  filter: '',
  drawImage,
};

const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const originalToDataURL = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'toDataURL',
);
function stubCanvas(toDataURL: () => string) {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: () => fakeCtx,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
    value: toDataURL,
    configurable: true,
    writable: true,
  });
}

// Over the 200KB skip threshold so the re-encode path actually runs.
const LARGE_BASE64 = 'A'.repeat(300 * 1024);

beforeEach(() => {
  drawImage.mockClear();
  fakeCtx.filter = '';
  vi.stubGlobal('Image', FakeImage);
  stubCanvas(() => 'data:image/jpeg;base64,PROCESSED');
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalGetContext) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      originalGetContext,
    );
  }
  if (originalToDataURL) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'toDataURL',
      originalToDataURL,
    );
  }
});

describe('preprocessReceiptImage (re-encode path)', () => {
  it('downscales a large capture to a grayscale JPEG', async () => {
    const result = await preprocessReceiptImage(LARGE_BASE64, 'image/png');
    expect(result).toEqual({ base64: 'PROCESSED', mimeType: 'image/jpeg' });
    // 3200x1600 capped at the 1600px client edge = 1600x800, in grayscale.
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 800);
    expect(fakeCtx.filter).toBe('grayscale(100%)');
  });

  it('falls back to the original bytes when the decode fails', async () => {
    const bad = `${LARGE_BASE64}%%`;
    const result = await preprocessReceiptImage(bad, 'image/png');
    expect(result).toEqual({ base64: bad, mimeType: 'image/png' });
  });
});
