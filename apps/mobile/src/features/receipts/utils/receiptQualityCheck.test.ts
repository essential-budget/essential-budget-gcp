/**
 * Unit tests: assessReceiptFrameQuality (v2 pricing P2, decision D4) - the
 * pure photo-quality heuristics. Synthetic frames model the calibration set
 * measured in real chromium (see the module header): sharp scans, blurred
 * gradients, flash washouts, receipt-on-table scenes with the paper variously
 * framed, cut off, or side-filling, and FADED-but-readable receipts (low
 * print contrast) on light and dark backgrounds - the class a fixed crisp
 * threshold falsely rejects as blurry.
 */

import { describe, it, expect } from 'vitest';
import type { GrayFrame } from './sweepScan';
import { assessReceiptFrameQuality } from './receiptQualityCheck';

/** Build an RGBA frame from a per-pixel luma function. */
function makeFrame(
  width: number,
  height: number,
  at: (x: number, y: number) => number,
): GrayFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = at(x, y);
      const i = (y * width + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

const W = 120;
const H = 160;

/** Full-bleed white scan with crisp print lines (the e2e fixture shape):
 * heavily clipped AND crisp, must never read as glare or cut-off. */
function whiteScanWithLines(): GrayFrame {
  return makeFrame(W, H, (_x, y) => (y % 8 === 4 ? 0 : 255));
}

/** A soft gradient with no crisp edge anywhere (motion blur / missed focus). */
function blurredFrame(): GrayFrame {
  return makeFrame(W, H, (_x, y) => Math.round((y / H) * 200));
}

/** A flash washout: the frame blown to clipped white, print destroyed. */
function glareFrame(): GrayFrame {
  return makeFrame(W, H, () => 255);
}

/**
 * Receipt on a dark table: paper strip (luma 230) on background (40) with
 * dark print lines, spanning rows [paperTop, paperBottom).
 */
function paperScene(paperTop: number, paperBottom: number): GrayFrame {
  return makeFrame(W, H, (x, y) => {
    const onPaper = y >= paperTop && y < paperBottom && x >= 36 && x < 84;
    if (!onPaper) return 40;
    const onText = y % 8 === 4 && x >= 44 && x < 76;
    return onText ? 20 : 230;
  });
}

/** Paper filling the frame WIDTH edge to edge (landscape long-receipt photo):
 * side truncation alone must not reject. */
function sideFillScene(): GrayFrame {
  return makeFrame(W, H, (x, y) => {
    const onPaper = y >= 20 && y < 140;
    if (!onPaper) return 40;
    const onText = y % 8 === 4 && x >= 8 && x < 112;
    return onText ? 20 : 230;
  });
}

/** 0..1 ramp of v across [a, b] (linear smoothing for soft/blurred edges). */
function rampT(v: number, a: number, b: number): number {
  return Math.min(1, Math.max(0, (v - a) / (b - a)));
}

interface FadedSceneOpts {
  /** Background (counter/table) luma. */
  bg: number;
  /** Paper-boundary ramp width in px (0 = hard edge; soft = shadowed edge). */
  softEdgePx?: number;
  /** Model motion blur: text becomes a low-amplitude 8-row bump and the paper
   * boundary is always soft. */
  blurred?: boolean;
}

/**
 * Faded thermal receipt on a counter (the checker-found class): paper luma 240
 * (cols 36-83, rows 20-139), print luma 190 - a ~50-luma step, clearly
 * readable at ~20% contrast but far below any crisp black-on-white step.
 */
function fadedReceiptScene({
  bg,
  softEdgePx = 0,
  blurred = false,
}: FadedSceneOpts): GrayFrame {
  const soft = blurred ? 8 : softEdgePx;
  return makeFrame(W, H, (x, y) => {
    const coverX = soft
      ? Math.min(rampT(x, 36 - soft, 36), rampT(83 + soft - x, 0, soft))
      : x >= 36 && x <= 83
        ? 1
        : 0;
    const coverY = soft
      ? Math.min(rampT(y, 20 - soft, 20), rampT(139 + soft - y, 0, soft))
      : y >= 20 && y <= 139
        ? 1
        : 0;
    const cover = Math.min(coverX, coverY);
    let paperLuma = 240;
    if (blurred) {
      // Blur flattens the faint stroke into a wide, shallow bump: deviation
      // 20 at the line center, fading to 0 over 4 rows on each side.
      const distToLine = Math.abs((((y % 8) + 8) % 8) - 4);
      if (x >= 44 && x < 76) paperLuma -= 20 * Math.max(0, 1 - distToLine / 4);
    } else if (y % 8 === 4 && x >= 44 && x < 76) {
      paperLuma = 190;
    }
    return Math.round(bg + (paperLuma - bg) * cover);
  });
}

describe('assessReceiptFrameQuality', () => {
  it('passes a crisp full-bleed white scan (clipped but sharp: the fixture shape)', () => {
    expect(assessReceiptFrameQuality(whiteScanWithLines())).toBeNull();
  });

  it('rejects a frame with no crisp edges as blurry', () => {
    expect(assessReceiptFrameQuality(blurredFrame())).toBe('blurry');
  });

  it('rejects a clipped frame with no surviving print as glare (not blurry)', () => {
    // Both the glare and blur signatures hold; glare is the diagnosis because
    // the clipping is the more specific, more actionable cause.
    expect(assessReceiptFrameQuality(glareFrame())).toBe('glare');
  });

  it('passes a well-framed receipt on a table', () => {
    expect(assessReceiptFrameQuality(paperScene(20, 140))).toBeNull();
  });

  it('rejects a receipt running off the top of the frame as cut-off', () => {
    expect(assessReceiptFrameQuality(paperScene(0, 110))).toBe('cut-off');
  });

  it('rejects a receipt clipped at BOTH top and bottom (taller than the frame)', () => {
    expect(assessReceiptFrameQuality(paperScene(0, H))).toBe('cut-off');
  });

  it('passes a side-filling receipt (vertical truncation is the cut-off signal)', () => {
    expect(assessReceiptFrameQuality(sideFillScene())).toBeNull();
  });

  it('skips the cut-off check when checkCutOff is false (long-receipt segments)', () => {
    expect(
      assessReceiptFrameQuality(paperScene(0, 110), { checkCutOff: false }),
    ).toBeNull();
  });

  it('returns no verdict for a frame too small to judge', () => {
    expect(assessReceiptFrameQuality(makeFrame(8, 8, () => 128))).toBeNull();
  });

  it('reads a featureless flat frame as blurry (nothing readable in it)', () => {
    expect(assessReceiptFrameQuality(makeFrame(W, H, () => 128))).toBe(
      'blurry',
    );
  });

  it('passes a faded but readable receipt on a light counter (the false-blurry class)', () => {
    // Print step 50 on a light background: every gradient sits far below a
    // crisp black-on-white step, so a FIXED crisp threshold sees zero crisp
    // pixels and hard-rejects a readable receipt. The adaptive thresholds
    // scale to the measured contrast and must pass it.
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 200 })),
    ).toBeNull();
  });

  it('passes a faded receipt on a dark table (sharpness judged at PRINT contrast)', () => {
    // The scene's global contrast (paper vs dark table) is high, so the
    // frame-level threshold is far above the faint print step; with soft
    // (shadowed) paper edges nothing in the frame clears it. Only the
    // print-region view - the detected paper interior judged at its OWN
    // paper-vs-print contrast - sees the crisp text. Fail-open demands it.
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 40, softEdgePx: 8 })),
    ).toBeNull();
  });

  it('still rejects a faded receipt that is ALSO blurred (light background)', () => {
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 200, blurred: true })),
    ).toBe('blurry');
  });

  it('still rejects a blurred faded receipt on a dark table (outline is not print)', () => {
    // The blurred paper OUTLINE keeps a strong gradient, but the print region
    // is inset from the detected bounds, so the outline cannot masquerade as
    // crisp print and the smeared text rejects.
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 40, blurred: true })),
    ).toBe('blurry');
  });

  it('falls back to the whole-frame view when the paper is too narrow to inset', () => {
    // A narrow strip's interior insets away to nothing, so there is no print
    // region; the crisp evidence must come from the whole-frame view alone
    // and the sharp strip still passes.
    const narrowStrip = makeFrame(W, H, (x, y) => {
      const onPaper = y >= 20 && y < 140 && x >= 40 && x < 80;
      if (!onPaper) return 40;
      const onText = y % 8 === 4 && x >= 48 && x < 72;
      return onText ? 20 : 230;
    });
    expect(assessReceiptFrameQuality(narrowStrip)).toBeNull();
  });

  it('honors crispGradientFloor (a floor above the print step restores the rejection)', () => {
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 200 }), {
        crispGradientFloor: 60,
      }),
    ).toBe('blurry');
  });

  it('honors crispContrastFraction (a full-range demand rejects the faded frame)', () => {
    expect(
      assessReceiptFrameQuality(fadedReceiptScene({ bg: 200 }), {
        crispContrastFraction: 1.2,
      }),
    ).toBe('blurry');
  });

  it('honors crispGradientMin as the glare print-survival threshold', () => {
    // An unreachable print-survival gradient turns the crisp white scan into
    // "clipped with no surviving print": the glare signature.
    expect(
      assessReceiptFrameQuality(whiteScanWithLines(), {
        crispGradientMin: 256,
      }),
    ).toBe('glare');
  });

  it('honors threshold overrides (blur floor of zero accepts the blurred frame)', () => {
    // Cut-off disabled to isolate the blur override: the gradient's bright
    // half legitimately reads as a paper block touching the bottom edge.
    expect(
      assessReceiptFrameQuality(blurredFrame(), {
        blurMaxCrispFraction: 0,
        checkCutOff: false,
      }),
    ).toBeNull();
  });

  it('honors glare overrides (requiring full clipping downgrades glare to blurry)', () => {
    // The all-255 frame stays glare at fraction 1.0, but a stricter minimum
    // above 1.0 can never be met, so the no-crisp-edges signature wins.
    expect(
      assessReceiptFrameQuality(glareFrame(), {
        glareMinClippedFraction: 1.01,
      }),
    ).toBe('blurry');
  });
});
