/**
 * Unit tests: preparePackagePhoto - the downscale a front-of-package
 * photograph takes before it is uploaded (C.2).
 *
 * WHAT THIS PROTECTS. The camera asks for a 4096px stream and captures the
 * whole frame at quality 0.95, so on a phone with a good camera a capture is
 * several megabytes, and base64 adds a third on top. The product-scan route
 * caps its photograph at 1_900_000 base64 characters and the photograph
 * travels in the SAME request as the barcode facts, so an oversized picture
 * 400s the write and the BARCODE is not attached either. Sending the capture
 * raw was exactly that bug: it survived every test and every dev machine
 * (whose webcam streams 720p) and failed on the phones the feature is for.
 *
 * It shares its encoder with the receipt path, and the ONE difference between
 * them is asserted here: a receipt is flattened to grayscale, a package keeps
 * its colour - it becomes the row's thumbnail, and the packaging is the thing
 * being recognised.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { preparePackagePhoto, ENCODE_SKIP_BYTES } from './encodeJpeg';

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  width = 4096;
  height = 3072;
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

// A 4K capture, over the skip threshold, so the re-encode path actually runs.
const LARGE_BASE64 = 'A'.repeat(3 * 1024 * 1024);

beforeEach(() => {
  drawImage.mockClear();
  fakeCtx.filter = '';
  vi.stubGlobal('Image', FakeImage);
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: () => fakeCtx,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'toDataURL', {
    value: () => 'data:image/jpeg;base64,PROCESSED',
    configurable: true,
    writable: true,
  });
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

describe('preparePackagePhoto', () => {
  it('downscales a 4K capture to the upload budget, IN COLOUR', async () => {
    const result = await preparePackagePhoto({
      base64: LARGE_BASE64,
      mimeType: 'image/jpeg',
    });

    expect(result).toEqual({ base64: 'PROCESSED', mimeType: 'image/jpeg' });
    // 4096x3072 capped at the 1600px longest edge = 1600x1200.
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
    // NOT grayscale: this picture becomes the row thumbnail, and the model
    // that reads the front for a name and a size is reading packaging.
    expect(fakeCtx.filter).toBe('');
  });

  it('never enlarges a picture already inside the budget', async () => {
    class SmallImage extends FakeImage {
      width = 800;
      height = 600;
    }
    vi.stubGlobal('Image', SmallImage);

    await preparePackagePhoto({
      base64: LARGE_BASE64,
      mimeType: 'image/jpeg',
    });

    // Blowing it up would make a bigger file carrying no more detail.
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 600);
  });

  it('leaves a small photograph alone', async () => {
    // Under the threshold, re-encoding costs more than it saves and only
    // degrades an already-small JPEG.
    const small = { base64: 'A'.repeat(1000), mimeType: 'image/jpeg' };
    expect(await preparePackagePhoto(small)).toBe(small);
    expect(drawImage).not.toHaveBeenCalled();
    expect(ENCODE_SKIP_BYTES).toBeGreaterThan(1000 * 0.75);
  });

  it('falls back to the original bytes when the decode fails', async () => {
    // A browser that cannot re-encode must still be able to record a scan:
    // the server normalizes whatever arrives, and a barcode is worth more
    // than a perfectly sized picture.
    const bad = { base64: `${LARGE_BASE64}%%`, mimeType: 'image/png' };
    expect(await preparePackagePhoto(bad)).toEqual(bad);
  });
});
