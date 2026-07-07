/**
 * Real-time receipt framing hint for the web camera (prototype). Given a
 * downscaled frame of the live preview, estimate how much of the frame WIDTH the
 * receipt spans and whether both side edges have margin, so the UI can nudge the
 * user to move closer, move back, or hold steady. Receipts are bright paper on a
 * darker surface, so we find the widest bright horizontal run (bounded by darker
 * margins) across a band of middle rows. Cheap, dependency-free, and good enough
 * for an advisory nudge - never a hard gate on the shutter.
 *
 * Width, not height, is the signal on purpose: a long receipt is captured as
 * several photos so its height is intentionally clipped, but every capture
 * (single or segment) needs the full width in frame and large enough to read.
 *
 * Pure and DOM-free so the logic is unit testable with small synthetic frames.
 */

export type FramingStatus = 'closer' | 'back' | 'good' | 'unknown';

export interface FramingResult {
  status: FramingStatus;
  /** Receipt width as a fraction of the frame width (0 when unknown). */
  widthFraction: number;
}

export interface FramingOptions {
  /** Below this width fraction the receipt is too small: move closer. */
  tooFar?: number;
  /** Minimum luminance spread (0..255) to trust a paper-vs-background split. */
  minContrast?: number;
  /** Required clear margin on each side, as a fraction of the width. */
  marginFraction?: number;
  /** Number of middle rows sampled for the bright run. */
  sampleRows?: number;
}

/** The pixel data of one (downscaled) frame; matches the shape of ImageData. */
interface Frame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function analyzeReceiptFraming(
  frame: Frame,
  options: FramingOptions = {},
): FramingResult {
  // A third of the frame width is plenty, not half: the capture is downscaled to
  // 1600px on the longest edge at upload, and a portrait receipt in a (usually
  // landscape) camera frame fills the HEIGHT at only ~a third of the width, so
  // demanding half nudged the user so close the receipt's top/bottom clipped out
  // of frame. Advisory only - this never gates the shutter.
  const tooFar = options.tooFar ?? 0.3;
  const minContrast = options.minContrast ?? 45;
  const marginFraction = options.marginFraction ?? 0.04;
  const sampleRows = options.sampleRows ?? 7;

  const { data, width, height } = frame;
  const unknown: FramingResult = { status: 'unknown', widthFraction: 0 };
  if (width < 8 || height < 8) return unknown;

  // Sample a band of rows across the vertical middle (35%..65%), tracking the
  // global luminance range so we can tell paper from background adaptively.
  const top = Math.floor(height * 0.35);
  const bottom = Math.floor(height * 0.65);
  const rows: number[][] = [];
  let minL = 255;
  let maxL = 0;
  for (let r = 0; r < sampleRows; r++) {
    const y = Math.round(
      top + ((bottom - top) * r) / Math.max(1, sampleRows - 1),
    );
    const row = new Array<number>(width);
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = base + x * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      row[x] = lum;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    rows.push(row);
  }

  // No clear paper-vs-background contrast (blank wall, white table, dark scene).
  if (maxL - minL < minContrast) return unknown;

  const threshold = minL + (maxL - minL) * 0.55;
  const minRun = Math.max(1, Math.floor(width * 0.1));
  const lefts: number[] = [];
  const rights: number[] = [];
  for (const row of rows) {
    let bestLen = 0;
    let bestStart = -1;
    let runLen = 0;
    let runStart = 0;
    for (let x = 0; x < width; x++) {
      if (row[x] >= threshold) {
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
    if (bestLen >= minRun) {
      lefts.push(bestStart);
      rights.push(bestStart + bestLen - 1);
    }
  }

  // Need a consistent bright run across most sampled rows to trust the read.
  if (lefts.length < Math.ceil(rows.length * 0.6)) return unknown;

  const left = median(lefts);
  const right = median(rights);
  const widthFraction = (right - left + 1) / width;
  const margin = width * marginFraction;
  const hasLeftMargin = left > margin;
  const hasRightMargin = right < width - 1 - margin;

  // A receipt too close to the camera overflows the frame, so its bright run
  // runs off a side (no margin) - that clipping IS the "move back" signal.
  let status: FramingStatus;
  if (!hasLeftMargin || !hasRightMargin) status = 'back';
  else if (widthFraction < tooFar) status = 'closer';
  else status = 'good';

  return { status, widthFraction };
}
