/**
 * Auto-placed crop box for the web receipt camera (no AI). Given a small
 * downscaled copy of the frame that was just captured, find the receipt (bright
 * paper on a darker surface, the same adaptive split receiptFraming uses) and
 * return a normalized CropRect around it with a little margin, so the cropper
 * opens with its corners already positioned around the receipt and the user
 * only fine-tunes instead of dragging from scratch.
 *
 * Advisory only, never destructive: when nothing paper-like is found with
 * confidence (low contrast, no tall bright block) detection returns null and
 * the caller opens the cropper at the FULL frame, which uploads the original
 * bytes untouched if accepted as-is (cropImage.isFullCrop). All thresholds are
 * heuristics tuned for "receipt on a table", kept as options for the tests.
 *
 * Pure and DOM-free so the geometry is unit testable with synthetic frames.
 */

import { clampCropRect, FULL_CROP, type CropRect } from './cropImage';
import { luma, type GrayFrame } from './sweepScan';

export interface AutoCropOptions {
  /** Minimum luminance spread (0..255) to trust a paper-vs-background split. */
  minContrast?: number;
  /** Margin kept around the detected receipt, as a fraction of each frame side. */
  marginFraction?: number;
  /** A row's bright run must span this fraction of the width to count as receipt. */
  minRunFraction?: number;
  /** The receipt block must span this fraction of the height to be trusted. */
  minHeightFraction?: number;
  /** Dark bands (dense print, shadows) up to this fraction of the height may
   * interrupt the block without splitting it. */
  maxGapFraction?: number;
}

/** One row's brightest horizontal run (receipt paper), in pixel columns. */
interface RowRun {
  start: number;
  end: number;
}

/** Nearest-rank percentile of an unsorted sample (p in [0,1]). */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round(p * (sorted.length - 1))),
  );
  return sorted[index];
}

/**
 * Detect the receipt's bounding box in a downscaled frame, or null when there
 * is no confident detection. The box comes back with `marginFraction` breathing
 * room on every side, clamped inside the frame.
 */
export function detectReceiptCropRect(
  frame: GrayFrame,
  options: AutoCropOptions = {},
): CropRect | null {
  const minContrast = options.minContrast ?? 45;
  const marginFraction = options.marginFraction ?? 0.04;
  const minRunFraction = options.minRunFraction ?? 0.12;
  const minHeightFraction = options.minHeightFraction ?? 0.15;
  const maxGapFraction = options.maxGapFraction ?? 0.04;

  const { data, width, height } = frame;
  if (width < 8 || height < 8) return null;

  // Pass 1: the global luminance range, so the paper-vs-background threshold
  // adapts to the scene instead of assuming absolute brightness.
  let minL = 255;
  let maxL = 0;
  for (let y = 0; y < height; y++) {
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      const lum = luma(data, base + x * 4);
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
  }
  // No clear paper-vs-background contrast (blank wall, white table, dark scene).
  if (maxL - minL < minContrast) return null;
  const threshold = minL + (maxL - minL) * 0.55;

  // Pass 2: each row's longest bright run. A row belongs to the receipt when
  // that run is wide enough to be paper rather than a glint.
  const minRun = Math.max(1, Math.floor(width * minRunFraction));
  const runs: Array<RowRun | null> = new Array<RowRun | null>(height);
  for (let y = 0; y < height; y++) {
    const base = y * width * 4;
    let bestLen = 0;
    let bestStart = -1;
    let runLen = 0;
    let runStart = 0;
    for (let x = 0; x < width; x++) {
      if (luma(data, base + x * 4) >= threshold) {
        if (runLen === 0) runStart = x;
        runLen++;
        if (runLen > bestLen) {
          bestLen = runLen;
          bestStart = runStart;
        }
      } else {
        runLen = 0;
      }
    }
    runs[y] =
      bestLen >= minRun
        ? { start: bestStart, end: bestStart + bestLen - 1 }
        : null;
  }

  // The receipt is the tallest contiguous block of receipt rows. Small gaps
  // (a dense print band, a shadow) may interrupt it without splitting it.
  const maxGap = Math.max(1, Math.round(height * maxGapFraction));
  let bestBlockStart = -1;
  let bestBlockEnd = -1;
  let bestCount = 0;
  let curStart = -1;
  let curCount = 0;
  let lastHit = -1;
  for (let y = 0; y < height; y++) {
    if (runs[y]) {
      if (curStart === -1) {
        curStart = y;
        curCount = 0;
      }
      curCount++;
      lastHit = y;
    } else if (curStart !== -1 && y - lastHit > maxGap) {
      if (curCount > bestCount) {
        bestCount = curCount;
        bestBlockStart = curStart;
        bestBlockEnd = lastHit;
      }
      curStart = -1;
    }
  }
  if (curStart !== -1 && curCount > bestCount) {
    bestCount = curCount;
    bestBlockStart = curStart;
    bestBlockEnd = lastHit;
  }
  if (bestCount < height * minHeightFraction) return null;

  // Side bounds from the block rows' run edges at the 10th/90th percentile:
  // robust to a stray bright row, generous to a slightly skewed receipt.
  const starts: number[] = [];
  const ends: number[] = [];
  for (let y = bestBlockStart; y <= bestBlockEnd; y++) {
    const run = runs[y];
    if (run) {
      starts.push(run.start);
      ends.push(run.end);
    }
  }
  const left = percentile(starts, 0.1);
  const right = percentile(ends, 0.9);

  const marginX = width * marginFraction;
  const marginY = height * marginFraction;
  return clampCropRect({
    x: (left - marginX) / width,
    y: (bestBlockStart - marginY) / height,
    w: (right - left + 1 + 2 * marginX) / width,
    h: (bestBlockEnd - bestBlockStart + 1 + 2 * marginY) / height,
  });
}

/**
 * The crop box the cropper should open with for a fresh capture: the detected
 * receipt bounds, or the full frame when there is no frame to analyze or no
 * confident detection (a full-frame box accepted untouched uploads the original
 * bytes, so the fallback stays non-destructive).
 */
export function initialCropRect(frame: GrayFrame | null): CropRect {
  return (frame ? detectReceiptCropRect(frame) : null) ?? FULL_CROP;
}
