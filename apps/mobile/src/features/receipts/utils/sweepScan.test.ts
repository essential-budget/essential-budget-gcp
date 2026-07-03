/**
 * Unit tests for the sweep-scan primitives: the sharpness measure, the vertical
 * overlap tracker, and the pure snap/gap decision gate. These are the
 * reliability-critical pieces (they replace the human's "hold still" and "keep
 * the overlap" judgment), so they are tested directly with synthetic frames.
 */

import { describe, it, expect } from 'vitest';
import {
  estimateSharpness,
  isPeakSharp,
  verticalProfile,
  bestVerticalShift,
  sweepGate,
  type GrayFrame,
  type SweepGateInput,
} from './sweepScan';

/** Build a grayscale frame from a per-pixel value function (0..255). */
function makeFrame(
  width: number,
  height: number,
  value: (x: number, y: number) => number,
): GrayFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = value(x, y);
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

describe('estimateSharpness', () => {
  it('scores crisp edges higher than a soft gradient of the same scene', () => {
    // Sharp: a hard-edged checkerboard (lots of texture). Blurred: a smooth
    // left-to-right ramp (low, uniform gradient), like a defocused/smeared frame.
    const sharp = makeFrame(40, 40, (x, y) =>
      (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0 ? 0 : 255,
    );
    const blurred = makeFrame(40, 40, (x) => (x / 40) * 255);
    expect(estimateSharpness(sharp)).toBeGreaterThan(
      estimateSharpness(blurred),
    );
  });

  it('returns 0 for a frame too small to have gradients', () => {
    expect(estimateSharpness(makeFrame(2, 2, () => 128))).toBe(0);
  });
});

describe('isPeakSharp', () => {
  it('is false during warmup, so the first frame never snaps instantly', () => {
    expect(isPeakSharp([100, 100, 100], { warmupFrames: 4 })).toBe(false);
  });

  it('is true once warmed up and the latest frame is near the recent peak', () => {
    expect(
      isPeakSharp([50, 80, 100, 98], { warmupFrames: 4, ratio: 0.82 }),
    ).toBe(true);
  });

  it('is false when the latest frame is well below the recent peak (blurred)', () => {
    expect(
      isPeakSharp([50, 80, 100, 40], { warmupFrames: 4, ratio: 0.82 }),
    ).toBe(false);
  });
});

describe('verticalProfile + bestVerticalShift', () => {
  // A frame whose "text rows" (high horizontal gradient) sit at a set of y's.
  function striped(height: number, textRows: Set<number>): GrayFrame {
    return makeFrame(40, height, (x, y) =>
      textRows.has(y) && x % 2 === 0 ? 0 : textRows.has(y) ? 255 : 200,
    );
  }

  it('recovers a known downward shift with high confidence', () => {
    // `from` has text at rows 25/26; after moving the phone down 10 rows the
    // same text appears at rows 15/16 in `to`. So to[y] matches from[y+10].
    const from = verticalProfile(striped(50, new Set([25, 26])));
    const to = verticalProfile(striped(50, new Set([15, 16])));
    const { shift, confidence } = bestVerticalShift(from, to, 25);
    expect(shift).toBe(10);
    expect(confidence).toBeGreaterThan(0.8);
  });

  it('reports ~zero shift for identical (motionless) frames', () => {
    const p = verticalProfile(striped(50, new Set([20, 21, 30])));
    const { shift, confidence } = bestVerticalShift(p, p, 25);
    expect(shift).toBe(0);
    expect(confidence).toBeGreaterThan(0.99);
  });
});

describe('sweepGate', () => {
  const base: SweepGateInput = {
    isFirst: false,
    sharp: true,
    framedWidth: true,
    advanceFraction: 0.4,
    confidence: 0.9,
  };

  it('snaps the first segment once it is sharp and framed', () => {
    expect(sweepGate({ ...base, isFirst: true })).toBe('snap');
  });

  it('asks to align when the first frame is not yet sharp/framed', () => {
    expect(sweepGate({ ...base, isFirst: true, sharp: false })).toBe('align');
  });

  it('holds steady when tracking confidence is low (too fast/featureless)', () => {
    expect(sweepGate({ ...base, confidence: 0.2 })).toBe('slow');
  });

  it('warns to back up when advance overshoots the overlap window', () => {
    expect(sweepGate({ ...base, advanceFraction: 0.7 })).toBe('too-far');
  });

  it('says keep advancing when not far enough yet', () => {
    expect(sweepGate({ ...base, advanceFraction: 0.2 })).toBe('advance');
  });

  it('nudges to slow down when advancing but blurry', () => {
    expect(sweepGate({ ...base, advanceFraction: 0.2, sharp: false })).toBe(
      'slow',
    );
  });

  it('snaps in the window when sharp and framed', () => {
    expect(sweepGate(base)).toBe('snap');
  });

  it('waits (slow) in the window when the frame is blurry', () => {
    expect(sweepGate({ ...base, sharp: false })).toBe('slow');
  });
});
