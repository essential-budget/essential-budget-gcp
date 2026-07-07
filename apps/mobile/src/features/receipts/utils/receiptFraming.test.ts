/**
 * Unit tests: analyzeReceiptFraming - the pure framing heuristic behind the web
 * camera's live "move closer / move back / hold steady" hint. Frames are small
 * synthetic grayscale images: a bright vertical band (the receipt) on a dark
 * background, at varying widths and positions.
 */

import { describe, it, expect } from 'vitest';
import { analyzeReceiptFraming } from './receiptFraming';

/**
 * Build an ImageData-shaped frame: pixels with x in [brightFrom, brightTo] are
 * bright paper (fg), the rest are dark background (bg). Uniform down each column
 * so any sampled row behaves the same.
 */
function frame(
  width: number,
  height: number,
  bright: [number, number] | null,
  bg = 20,
  fg = 235,
) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isBright = bright !== null && x >= bright[0] && x <= bright[1];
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

describe('analyzeReceiptFraming', () => {
  it('reports "good" when a well-margined band fills a healthy share of the width', () => {
    const result = analyzeReceiptFraming(frame(100, 100, [20, 80]));
    expect(result.status).toBe('good');
    expect(result.widthFraction).toBeCloseTo(0.61, 1);
  });

  it('reports "closer" when the receipt is a small band in the middle', () => {
    const result = analyzeReceiptFraming(frame(100, 100, [40, 60]));
    expect(result.status).toBe('closer');
    expect(result.widthFraction).toBeLessThan(0.3);
  });

  it('reports "good" once the receipt spans about a third of the width (relaxed threshold)', () => {
    // ~0.41 of the width, both side edges margined: too small under the old 0.5
    // target (would clip a portrait receipt), comfortably "good" at 0.3 so the
    // user can hold the phone back far enough to fit the whole receipt.
    const result = analyzeReceiptFraming(frame(100, 100, [30, 70]));
    expect(result.status).toBe('good');
    expect(result.widthFraction).toBeCloseTo(0.41, 1);
  });

  it('reports "back" when the receipt runs off the left edge (no left margin)', () => {
    const result = analyzeReceiptFraming(frame(100, 100, [0, 70]));
    expect(result.status).toBe('back');
  });

  it('reports "back" when the receipt runs off the right edge (no right margin)', () => {
    const result = analyzeReceiptFraming(frame(100, 100, [30, 99]));
    expect(result.status).toBe('back');
  });

  it('reports "unknown" when there is no paper-vs-background contrast', () => {
    const flat = analyzeReceiptFraming(frame(100, 100, null, 130, 130));
    expect(flat.status).toBe('unknown');
    expect(flat.widthFraction).toBe(0);
  });

  it('reports "unknown" for a tiny frame', () => {
    expect(analyzeReceiptFraming(frame(4, 4, [1, 2])).status).toBe('unknown');
  });
});
