/**
 * On-device receipt photo-quality heuristics (v2 pricing P2, decision D4): a
 * captured/picked photo is rejected BEFORE upload when it is obviously
 * unreadable, so a free user's lifetime scans (and everyone's AI budget) are
 * never spent on a photo the parse would fail anyway. Three checks:
 *
 *   - glare   exposure clipping: most of the frame is blown to white AND no
 *             crisp print survives (a flash washout). A bright SCAN or white
 *             digital receipt also clips, but keeps its crisp text, so it
 *             passes - the clipped-plus-no-edges pair is what identifies glare.
 *             Surviving print is judged at the ABSOLUTE gradient threshold: on
 *             a mostly-clipped frame, print that survived is necessarily
 *             high-contrast against the clipped white.
 *   - blurry  the frame has (almost) no crisp edges at all: motion blur or
 *             missed focus flattens every text stroke's gradient. "Crisp" is
 *             judged against thresholds ADAPTED to the measured luminance
 *             contrast (the same adapt-to-the-scene idea as receiptAutoCrop's
 *             paper/background split), so a faded-but-readable receipt - a
 *             months-old thermal print whose text step is far below a crisp
 *             black-on-white step - is NOT mistaken for blur. Two views must
 *             BOTH find nothing crisp before the frame rejects: the whole
 *             frame at a threshold scaled to the frame's contrast, and the
 *             detected receipt's interior at a threshold scaled to the PRINT
 *             contrast (paper vs its own text). The interior is inset from the
 *             detected bounds so the paper outline (or its blur spread) never
 *             counts as print evidence.
 *   - cut-off the detected receipt paper runs off the TOP or BOTTOM of the
 *             frame while the photo still shows background (a scene, not a
 *             full-bleed scan). Vertical truncation loses whole sections
 *             (merchant header, totals), which is the classic unusable photo.
 *             Side-filling framings and full-bleed scans/screenshots pass, and
 *             so does an undetectable (low-contrast) scene - this check only
 *             fires on confident evidence.
 *
 * Thresholds were calibrated against the e2e fixture set plus degraded
 * variants (5px blur, radial flash washout, thermal-fade remaps, synthetic
 * cut-off and faded-receipt scenes) in real chromium: sharp fixtures score a
 * crisp-edge fraction of 0.016-0.15 and every blurred/glared variant 0.000,
 * while faded remaps (print step ~50 of 255, clearly readable) score
 * 0.007-0.15 under the adaptive thresholds - and 0.000 under a fixed
 * threshold, which is why the thresholds adapt. Faded variants that are ALSO
 * blurred still score 0.000 and reject. Relative to a fixed-threshold check
 * the adaptive one is strictly fail-open: every photo a fixed threshold
 * accepts is still accepted; only false "blurry" rejections are lifted. All
 * thresholds are options for the tests.
 *
 * Pure and DOM-free (same contract as receiptFraming/sweepScan): the frame
 * comes from utils/analysisFrame.ts, so every verdict is unit-testable with
 * synthetic frames.
 */

import { luma, type GrayFrame } from './sweepScan';
import { detectReceiptCropRect } from './receiptAutoCrop';
import type { CropRect } from './cropImage';

/** Why a photo was rejected; drives the retake guidance copy. */
export type ReceiptQualityIssue = 'blurry' | 'glare' | 'cut-off';

export interface ReceiptQualityOptions {
  /** Run the cut-off (paper leaves the frame) check. Long-receipt segments
   * intentionally clip top/bottom, so their callers disable it. */
  checkCutOff?: boolean;
  /** Luma at/above which a pixel counts as exposure-clipped (blown white). */
  clipLumaMin?: number;
  /** ABSOLUTE central-difference gradient at/above which an edge counts as
   * surviving print for the glare check (crisp text against clipped white). */
  crispGradientMin?: number;
  /** Lower bound of the ADAPTIVE crisp threshold used by the blur check
   * (keeps sensor/JPEG noise from ever counting as crisp). */
  crispGradientFloor?: number;
  /** Fraction of the measured robust luminance range that a gradient must
   * reach to count as crisp for the blur check. */
  crispContrastFraction?: number;
  /** Below this crisp-edge fraction (in BOTH adaptive views) the frame is
   * blurry. */
  blurMaxCrispFraction?: number;
  /** At/above this clipped fraction the frame is glare-suspect... */
  glareMinClippedFraction?: number;
  /** ...and it is glare when its surviving-print fraction is below this. */
  glareMaxCrispFraction?: number;
  /** How close (fraction of a side) the detected paper must be to a frame
   * edge to count as touching it. */
  edgeTouchTolerance?: number;
  /** Frames smaller than this on either side are not judged (no verdict). */
  minDimension?: number;
}

/** Luma percentile trim on each side when measuring contrast, so a stray
 * speck or glint cannot inflate the measured range. */
const CONTRAST_TRIM = 0.005;
/** Print-region inset from the detected paper bounds: fraction of each rect
 * side, with a pixel minimum that clears a blurred outline's spread. */
const REGION_INSET_FRACTION = 0.02;
const REGION_INSET_MIN_PX = 12;
/** Minimum inset-region side; smaller regions carry too few pixels to judge. */
const REGION_MIN_SIZE_PX = 16;

/** Inclusive pixel bounds of a frame sub-rectangle. */
interface PixelRegion {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Per-pixel luma plane of an RGBA frame. */
function lumaPlaneOf(frame: GrayFrame): Float32Array {
  const { data, width, height } = frame;
  const total = width * height;
  const plane = new Float32Array(total);
  for (let p = 0; p < total; p++) plane[p] = luma(data, p * 4);
  return plane;
}

/** Robust luminance spread within a region: the distance between the trimmed
 * low/high luma percentiles (histogram based, single pass). */
function robustLumaRange(
  plane: Float32Array,
  width: number,
  region: PixelRegion,
): number {
  const hist = new Uint32Array(256);
  let count = 0;
  for (let y = region.y0; y <= region.y1; y++) {
    const row = y * width;
    for (let x = region.x0; x <= region.x1; x++) {
      hist[Math.round(plane[row + x])]++;
      count++;
    }
  }
  const lowTarget = count * CONTRAST_TRIM;
  const highTarget = count * (1 - CONTRAST_TRIM);
  let low = 0;
  let high = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  return Math.max(0, high - low);
}

/** The detected paper bounds inset to the print interior (see the region
 * constants), or null when the inset leaves too little area to judge. */
function insetPrintRegion(
  rect: CropRect,
  width: number,
  height: number,
): PixelRegion | null {
  const x0 = Math.round(rect.x * width);
  const y0 = Math.round(rect.y * height);
  const x1 = Math.round((rect.x + rect.w) * width) - 1;
  const y1 = Math.round((rect.y + rect.h) * height) - 1;
  const insetX = Math.max(
    REGION_INSET_MIN_PX,
    Math.round((x1 - x0) * REGION_INSET_FRACTION),
  );
  const insetY = Math.max(
    REGION_INSET_MIN_PX,
    Math.round((y1 - y0) * REGION_INSET_FRACTION),
  );
  const region = {
    x0: x0 + insetX,
    y0: y0 + insetY,
    x1: x1 - insetX,
    y1: y1 - insetY,
  };
  if (
    region.x1 - region.x0 < REGION_MIN_SIZE_PX ||
    region.y1 - region.y0 < REGION_MIN_SIZE_PX
  ) {
    return null;
  }
  return region;
}

interface CrispFractions {
  /** Whole-frame fraction at the ABSOLUTE threshold (glare's print survival). */
  absolute: number;
  /** Whole-frame fraction at the frame-contrast-adaptive threshold. */
  global: number;
  /** Print-region fraction at the print-contrast-adaptive threshold. */
  region: number | null;
}

/** One gradient pass, three crisp counters (see CrispFractions). */
function crispFractions(
  plane: Float32Array,
  width: number,
  height: number,
  printRegion: PixelRegion | null,
  absoluteMin: number,
  globalMin: number,
  regionMin: number | null,
): CrispFractions {
  let absoluteCount = 0;
  let globalCount = 0;
  let regionCount = 0;
  let regionArea = 0;
  const rx0 = printRegion ? Math.max(1, printRegion.x0) : 0;
  const rx1 = printRegion ? Math.min(width - 2, printRegion.x1) : -1;
  const ry0 = printRegion ? Math.max(1, printRegion.y0) : 0;
  const ry1 = printRegion ? Math.min(height - 2, printRegion.y1) : -1;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const gx = Math.abs(plane[p + 1] - plane[p - 1]);
      const gy = Math.abs(plane[p + width] - plane[p - width]);
      const g = Math.max(gx, gy);
      if (g >= absoluteMin) absoluteCount++;
      if (g >= globalMin) globalCount++;
      if (regionMin !== null && x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1) {
        regionArea++;
        if (g >= regionMin) regionCount++;
      }
    }
  }
  const interior = (width - 2) * (height - 2);
  return {
    absolute: absoluteCount / interior,
    global: globalCount / interior,
    region: regionArea > 0 ? regionCount / regionArea : null,
  };
}

/**
 * Assess one analysis frame. Returns the single most actionable issue, or
 * null when the photo is acceptable (or too small/undetectable to judge -
 * this check only ever rejects on confident evidence).
 */
export function assessReceiptFrameQuality(
  frame: GrayFrame,
  options: ReceiptQualityOptions = {},
): ReceiptQualityIssue | null {
  const checkCutOff = options.checkCutOff ?? true;
  const clipLumaMin = options.clipLumaMin ?? 251;
  const crispGradientMin = options.crispGradientMin ?? 80;
  const crispGradientFloor = options.crispGradientFloor ?? 20;
  const crispContrastFraction = options.crispContrastFraction ?? 0.3;
  const blurMaxCrispFraction = options.blurMaxCrispFraction ?? 0.004;
  const glareMinClippedFraction = options.glareMinClippedFraction ?? 0.45;
  const glareMaxCrispFraction = options.glareMaxCrispFraction ?? 0.004;
  const edgeTouchTolerance = options.edgeTouchTolerance ?? 0.015;
  const minDimension = options.minDimension ?? 48;

  const { width, height } = frame;
  if (width < minDimension || height < minDimension) return null;

  const plane = lumaPlaneOf(frame);
  const total = width * height;
  let clipped = 0;
  for (let p = 0; p < total; p++) {
    if (plane[p] >= clipLumaMin) clipped++;
  }
  const clippedFraction = clipped / total;

  // The detected paper bounds serve both the print-contrast view of the blur
  // check and the cut-off geometry; margin 0 gives the raw block bounds.
  const rect = detectReceiptCropRect(frame, { marginFraction: 0 });
  const printRegion = rect ? insetPrintRegion(rect, width, height) : null;

  const frameRegion = { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
  const globalThreshold = Math.max(
    crispGradientFloor,
    crispContrastFraction * robustLumaRange(plane, width, frameRegion),
  );
  const regionThreshold = printRegion
    ? Math.max(
        crispGradientFloor,
        crispContrastFraction * robustLumaRange(plane, width, printRegion),
      )
    : null;
  const crisp = crispFractions(
    plane,
    width,
    height,
    printRegion,
    crispGradientMin,
    globalThreshold,
    regionThreshold,
  );

  // Glare before blur: a washed-out frame also has no crisp edges, and the
  // clipping is the more specific (and more actionable) diagnosis.
  if (
    clippedFraction >= glareMinClippedFraction &&
    crisp.absolute < glareMaxCrispFraction
  ) {
    return 'glare';
  }
  // Blurry only when BOTH adaptive views agree there is nothing crisp.
  if (Math.max(crisp.global, crisp.region ?? 0) < blurMaxCrispFraction) {
    return 'blurry';
  }

  if (!checkCutOff || !rect) return null;
  // Cut-off: where does the detected paper block sit relative to the frame?
  const touchesTop = rect.y <= edgeTouchTolerance;
  const touchesBottom = rect.y + rect.h >= 1 - edgeTouchTolerance;
  const touchesLeft = rect.x <= edgeTouchTolerance;
  const touchesRight = rect.x + rect.w >= 1 - edgeTouchTolerance;
  const fullBleed = touchesTop && touchesBottom && touchesLeft && touchesRight;
  if ((touchesTop || touchesBottom) && !fullBleed) return 'cut-off';
  return null;
}
