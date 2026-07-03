// @vitest-environment jsdom
/**
 * Unit tests: fitLongReceiptSegments - the client-side guard that keeps a long
 * receipt's captured photos under the server's combined (1.9M) and
 * per-additional-image (1.2M) base64 caps. Without it a dense multi-photo
 * receipt is rejected server-side AFTER capture ("Invalid input"), so the
 * receipt never gets created and the failure looks silent. The real encoder
 * needs a canvas; here it is injected so the fit/ladder logic is tested purely.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  fitLongReceiptSegments,
  segmentsFitUploadCaps,
  combinedBase64Length,
  RECEIPT_UPLOAD_COMBINED_LIMIT,
  RECEIPT_ADDITIONAL_IMAGE_LIMIT,
} from './useReceiptCapture';

const seg = (len: number) => ({
  base64: 'x'.repeat(len),
  mimeType: 'image/jpeg',
});

/**
 * Fake re-encoder whose output size scales with the target dimension (a smaller
 * ladder step yields a smaller image, like a real downscale). Records the
 * (dimension, quality) of every call so tests can assert the ladder walked.
 */
function scalingEncoder(bytesPerDim: number) {
  const calls: Array<{ maxDimension: number; quality: number }> = [];
  const encode = vi.fn(
    async (
      _b64: string,
      _mime: string,
      maxDimension: number,
      quality: number,
    ) => {
      calls.push({ maxDimension, quality });
      return {
        base64: 'x'.repeat(Math.round(maxDimension * bytesPerDim)),
        mimeType: 'image/jpeg',
      };
    },
  );
  return { encode, calls };
}

const withinCaps = (segments: Array<{ base64: string }>) =>
  combinedBase64Length(segments as never) <= RECEIPT_UPLOAD_COMBINED_LIMIT &&
  segments
    .slice(1)
    .every((s) => s.base64.length <= RECEIPT_ADDITIONAL_IMAGE_LIMIT);

describe('combinedBase64Length', () => {
  it('sums the base64 lengths', () => {
    expect(combinedBase64Length([seg(10), seg(20), seg(5)])).toBe(35);
    expect(combinedBase64Length([])).toBe(0);
  });
});

describe('segmentsFitUploadCaps', () => {
  it('accepts a capture within both the combined and per-segment caps', () => {
    expect(segmentsFitUploadCaps([seg(800_000), seg(800_000)])).toBe(true);
  });

  it('rejects when combined exceeds the cap', () => {
    expect(segmentsFitUploadCaps([seg(1_100_000), seg(1_100_000)])).toBe(false);
  });

  it('rejects a per-additional segment over its cap even when combined fits', () => {
    // seg1 tiny, seg2 = 1.3M: combined 1.3M < 1.9M, but the additional image
    // exceeds the 1.2M per-item cap - the combined-only check would miss this.
    const segments = [seg(100_000), seg(1_300_000)];
    expect(combinedBase64Length(segments)).toBeLessThanOrEqual(
      RECEIPT_UPLOAD_COMBINED_LIMIT,
    );
    expect(segments[1].base64.length).toBeGreaterThan(
      RECEIPT_ADDITIONAL_IMAGE_LIMIT,
    );
    expect(segmentsFitUploadCaps(segments)).toBe(false);
  });

  it('ignores the per-additional cap for a lone primary image', () => {
    expect(segmentsFitUploadCaps([seg(1_500_000)])).toBe(true);
  });
});

describe('fitLongReceiptSegments', () => {
  it('is a no-op for a single image (never re-encodes)', async () => {
    const { encode } = scalingEncoder(700);
    const input = [seg(800_000)];
    const out = await fitLongReceiptSegments(input, encode);
    expect(out).toBe(input);
    expect(encode).not.toHaveBeenCalled();
  });

  it('is a no-op when the capture already fits both caps', async () => {
    const { encode } = scalingEncoder(700);
    const input = [seg(800_000), seg(800_000)]; // combined 1.6M, each < 1.2M
    const out = await fitLongReceiptSegments(input, encode);
    expect(out).toBe(input);
    expect(encode).not.toHaveBeenCalled();
  });

  it('re-compresses down the ladder until the combined cap is met', async () => {
    const { encode, calls } = scalingEncoder(700);
    const input = [seg(1_100_000), seg(1_100_000)]; // combined 2.2M > 1.9M
    const out = await fitLongReceiptSegments(input, encode);
    expect(withinCaps(out)).toBe(true);
    // 1400 step (2x980k = 1.96M) still over; 1200 step (2x840k = 1.68M) fits.
    expect(calls.map((c) => c.maxDimension)).toEqual([1400, 1400, 1200, 1200]);
  });

  it('re-compresses when only an additional image exceeds the per-item cap', async () => {
    const { encode } = scalingEncoder(700);
    // Combined (1.4M) is fine, but the 2nd photo alone exceeds 1.2M.
    const input = [seg(100_000), seg(1_300_000)];
    const out = await fitLongReceiptSegments(input, encode);
    expect(withinCaps(out)).toBe(true);
    expect(encode).toHaveBeenCalled();
  });

  it('falls back to the original set when re-encoding fails', async () => {
    const encode = vi.fn(async () => {
      throw new Error('canvas unavailable');
    });
    const input = [seg(1_100_000), seg(1_100_000)];
    const out = await fitLongReceiptSegments(input, encode);
    expect(out).toBe(input); // unchanged; the caller's size guard catches it
  });

  it('returns the best-effort smallest set when even the last step cannot fit', async () => {
    const { encode, calls } = scalingEncoder(2000); // huge: nothing fits
    const input = [seg(1_500_000), seg(1_500_000)];
    const out = await fitLongReceiptSegments(input, encode);
    expect(out).toHaveLength(2);
    // Walked every ladder step (two encodes each), returned the smallest (1000).
    expect(calls.map((c) => c.maxDimension)).toEqual([
      1400, 1400, 1200, 1200, 1000, 1000,
    ]);
    expect(out[0].base64.length).toBe(2_000_000);
  });
});
