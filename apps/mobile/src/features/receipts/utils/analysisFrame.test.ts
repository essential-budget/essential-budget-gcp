/**
 * Unit tests: analysisFrame (v2 pricing P2) - the DOM seam that decodes a
 * base64 image and rasterizes the downscaled RGBA analysis frame. jsdom never
 * loads images (its Image fires no events), so the browser primitives are
 * stubbed at their boundaries; what is under test is the orchestration:
 * capability probe BEFORE decode (fail open without decoding when no 2d
 * context exists), downscale geometry, and the fail-open null on every
 * failure mode.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  decodeBase64Image,
  imageToAnalysisFrame,
  QUALITY_ANALYSIS_MAX_EDGE,
} from './analysisFrame';

/** Instrumented Image stub: data URLs containing "BAD" fail to decode. */
let imageConstructions = 0;
class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  width = 2400;
  height = 1200;
  constructor() {
    imageConstructions++;
  }
  set src(value: string) {
    queueMicrotask(() => {
      if (value.includes('BAD')) this.onerror?.();
      else this.onload?.();
    });
  }
}

const fakeImageData = {
  data: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
};
const drawImage = vi.fn();
const getImageData = vi.fn(() => fakeImageData);
const fakeCtx = { drawImage, getImageData };

const originalGetContext = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
function stubGetContext(impl: () => unknown) {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: impl,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  imageConstructions = 0;
  drawImage.mockClear();
  getImageData.mockClear().mockReturnValue(fakeImageData);
  vi.stubGlobal('Image', FakeImage);
  stubGetContext(() => fakeCtx);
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
});

describe('decodeBase64Image', () => {
  it('resolves the decoded element with a data URL of the given mime', async () => {
    const img = await decodeBase64Image('AAAA', 'image/png');
    expect(img.width).toBe(2400);
  });

  it('rejects when the image cannot be decoded', async () => {
    await expect(decodeBase64Image('BAD', 'image/jpeg')).rejects.toThrow(
      'Image decode failed',
    );
  });
});

describe('imageToAnalysisFrame', () => {
  it('rasterizes at the analysis size, preserving aspect', async () => {
    const frame = await imageToAnalysisFrame('AAAA', 'image/jpeg');
    expect(frame).toBe(fakeImageData);
    // 2400x1200 downscaled to the 1200 max edge = 1200x600.
    expect(QUALITY_ANALYSIS_MAX_EDGE).toBe(1200);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1200, 600);
    expect(getImageData).toHaveBeenCalledWith(0, 0, 1200, 600);
  });

  it('never upscales an image already smaller than the analysis size', async () => {
    class SmallImage extends FakeImage {
      width = 300;
      height = 400;
    }
    vi.stubGlobal('Image', SmallImage);
    const frame = await imageToAnalysisFrame('AAAA', 'image/jpeg');
    expect(frame).toBe(fakeImageData);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 300, 400);
  });

  it('fails open (null) without touching Image when there is no 2d context', async () => {
    stubGetContext(() => null);
    expect(await imageToAnalysisFrame('AAAA', 'image/jpeg')).toBeNull();
    // The capability probe must run FIRST: on jsdom an Image never fires its
    // load events, so decoding before probing would hang forever.
    expect(imageConstructions).toBe(0);
  });

  it('fails open (null) when the image cannot be decoded', async () => {
    expect(await imageToAnalysisFrame('BAD', 'image/jpeg')).toBeNull();
  });

  it('fails open (null) when reading pixels throws', async () => {
    getImageData.mockImplementation(() => {
      throw new Error('tainted');
    });
    expect(await imageToAnalysisFrame('AAAA', 'image/jpeg')).toBeNull();
  });
});
