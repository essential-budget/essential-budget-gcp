/**
 * Unit tests: detectReceiptCropRect / initialCropRect - the pure geometry
 * behind the camera's auto-placed crop box. Frames are small synthetic
 * grayscale images: a bright rectangle (the receipt) on a dark background.
 */

import { describe, it, expect } from 'vitest';
import { detectReceiptCropRect, initialCropRect } from './receiptAutoCrop';
import { FULL_CROP, isFullCrop } from './cropImage';

interface BrightRect {
  x: [number, number];
  y: [number, number];
}

/**
 * Build an ImageData-shaped frame: pixels inside any of the bright rects are
 * paper (fg), the rest are dark background (bg).
 */
function frame(
  width: number,
  height: number,
  brights: BrightRect[],
  bg = 20,
  fg = 235,
) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isBright = brights.some(
        (b) => x >= b.x[0] && x <= b.x[1] && y >= b.y[0] && y <= b.y[1],
      );
      const v = isBright ? fg : bg;
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('detectReceiptCropRect', () => {
  it('boxes the receipt with a margin on every side', () => {
    // Receipt spans x 30..70, y 20..80 of a 100x100 frame; the default 4%
    // margin puts the box 4px outside each detected edge.
    const rect = detectReceiptCropRect(
      frame(100, 100, [{ x: [30, 70], y: [20, 80] }]),
    );
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeCloseTo(0.26, 2);
    expect(rect!.y).toBeCloseTo(0.16, 2);
    expect(rect!.w).toBeCloseTo(0.49, 2);
    expect(rect!.h).toBeCloseTo(0.69, 2);
  });

  it('ignores a small bright patch away from the receipt (glare, a napkin)', () => {
    const rect = detectReceiptCropRect(
      frame(100, 100, [
        { x: [20, 60], y: [30, 90] }, // the receipt
        { x: [80, 95], y: [10, 12] }, // a bright speck above-right of it
      ]),
    );
    expect(rect).not.toBeNull();
    // The box tracks the receipt only: right edge ~0.60 + margin, not the speck.
    expect(rect!.x).toBeCloseTo(0.16, 2);
    expect(rect!.y).toBeCloseTo(0.26, 2);
    expect(rect!.w).toBeCloseTo(0.49, 2);
    expect(rect!.h).toBeCloseTo(0.69, 2);
  });

  it('bridges a small dark band (dense print) instead of splitting the receipt', () => {
    // Rows 50..52 are dark, within the default gap tolerance (4% of height).
    const rect = detectReceiptCropRect(
      frame(100, 100, [
        { x: [30, 70], y: [20, 49] },
        { x: [30, 70], y: [53, 80] },
      ]),
    );
    expect(rect).not.toBeNull();
    expect(rect!.y).toBeCloseTo(0.16, 2);
    expect(rect!.h).toBeCloseTo(0.69, 2);
  });

  it('clamps inside the frame when the receipt touches the edges', () => {
    // Receipt fills the width and runs off the top; only the bottom band of
    // background is visible.
    const rect = detectReceiptCropRect(
      frame(100, 100, [{ x: [0, 99], y: [0, 89] }]),
    );
    expect(rect).not.toBeNull();
    // The margin has nowhere to go on the touched sides: those edges clamp to
    // the frame instead of going negative or past 1.
    expect(rect!.x).toBe(0);
    expect(rect!.y).toBe(0);
    expect(rect!.w).toBe(1);
    expect(rect!.h).toBeCloseTo(0.98, 2);
  });

  it('returns null when there is no paper-vs-background contrast', () => {
    expect(detectReceiptCropRect(frame(100, 100, [], 130, 130))).toBeNull();
  });

  it('returns null when the bright area is too short to be a receipt', () => {
    expect(
      detectReceiptCropRect(frame(100, 100, [{ x: [10, 90], y: [40, 44] }])),
    ).toBeNull();
  });

  it('returns null for a tiny frame', () => {
    expect(
      detectReceiptCropRect(frame(4, 4, [{ x: [1, 2], y: [1, 2] }])),
    ).toBeNull();
  });
});

describe('initialCropRect', () => {
  it('returns the detected box when the receipt is found', () => {
    const rect = initialCropRect(
      frame(100, 100, [{ x: [30, 70], y: [20, 80] }]),
    );
    expect(rect.x).toBeCloseTo(0.26, 2);
    expect(isFullCrop(rect)).toBe(false);
  });

  it('falls back to the full frame when there is no frame to analyze', () => {
    expect(initialCropRect(null)).toEqual(FULL_CROP);
  });

  it('falls back to the full frame when detection is not confident', () => {
    expect(initialCropRect(frame(100, 100, [], 130, 130))).toEqual(FULL_CROP);
  });
});
