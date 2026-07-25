/**
 * Sweep-scan primitives for the long-receipt "pan top to bottom" prototype.
 *
 * A sweep auto-captures overlapping segments as the user moves the phone down a
 * long receipt, then feeds them to the SAME model overlap-merge the manual
 * multi-photo flow uses - so the parse side is unchanged and equally reliable.
 * The only new risk is capture quality, so a frame is auto-snapped ONLY when
 * three gates pass:
 *   - sharpness  (reject motion blur; see estimateSharpness)
 *   - advance    (enough downward motion for ~60-70% overlap, so the model has
 *                 overlap to merge and no lines are silently skipped)
 *   - framing    (the receipt fills the width; from receiptFraming)
 *
 * These helpers are pure and DOM-free so the gating logic is unit testable with
 * small synthetic frames and profiles, independent of the camera.
 */

export interface GrayFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Rec. 601 luminance of the RGBA pixel at byte offset `i`. Shared by the
 * receipt frame-analysis utils (sweep gating, framing, auto-crop detection). */
export function luma(data: Uint8ClampedArray, i: number): number {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}

/**
 * Focus/sharpness score: the mean squared image gradient (a Tenengrad-style
 * focus measure). Crisp edges score high; motion blur and defocus flatten the
 * gradient and score low. The magnitude is scale- and content-dependent, so use
 * it RELATIVELY (this frame vs recent frames of the same scene), never as an
 * absolute threshold.
 */
export function estimateSharpness(frame: GrayFrame): number {
  const { data, width, height } = frame;
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const gx = luma(data, i + 4) - luma(data, i - 4);
      const gy = luma(data, i + width * 4) - luma(data, i - width * 4);
      sum += gx * gx + gy * gy;
      count++;
    }
  }
  return count ? sum / count : 0;
}

export interface SharpnessGateOptions {
  /** Minimum samples before a "sharp" verdict is trusted, so the relative peak
   * is real and autofocus has had time to settle. */
  warmupFrames?: number;
  /** A frame is sharp when its score is at least this fraction of the peak. */
  ratio?: number;
}

/**
 * Whether the MOST RECENT sharpness sample (the last element of `window`) is
 * sharp relative to the recent peak. Requires a warmup of `warmupFrames` samples
 * first, so the sweep never snaps its very first frame the instant it appears
 * (before autofocus settles) - which matters because sweep has no per-frame
 * review to catch a blurred capture.
 */
export function isPeakSharp(
  window: number[],
  options: SharpnessGateOptions = {},
): boolean {
  const warmupFrames = options.warmupFrames ?? 4;
  const ratio = options.ratio ?? 0.82;
  if (window.length < warmupFrames) return false;
  const current = window[window.length - 1];
  const peak = Math.max(...window);
  return peak > 0 && current >= ratio * peak;
}

/**
 * Per-row horizontal-gradient energy: a 1D vertical signature of the frame.
 * Text rows peak, blank paper is near zero, so the profile is a fingerprint of
 * where the receipt is along its length - used to measure how far the view
 * scrolled between two frames.
 */
export function verticalProfile(frame: GrayFrame): Float64Array {
  const { data, width, height } = frame;
  const profile = new Float64Array(height);
  const denom = Math.max(1, width - 1);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    const base = y * width * 4;
    for (let x = 1; x < width; x++) {
      const i = base + x * 4;
      sum += Math.abs(luma(data, i) - luma(data, i - 4));
    }
    profile[y] = sum / denom;
  }
  return profile;
}

/**
 * Best downward shift (in rows, >= 0) that aligns `from` onto `to`, by
 * normalized cross-correlation over [0, maxShift]. A downward phone sweep moves
 * content UP in the frame, so a feature at row `y + shift` in `from` appears at
 * row `y` in `to`. Returns the shift and a 0..1 confidence (the correlation at
 * that shift); low confidence means motion was too fast (blur) or the overlap
 * left the search window, and the caller should hold instead of trusting it.
 */
export function bestVerticalShift(
  from: Float64Array,
  to: Float64Array,
  maxShift: number,
): { shift: number; confidence: number } {
  const n = Math.min(from.length, to.length);
  const limit = Math.max(0, Math.min(Math.floor(maxShift), n - 1));
  const minOverlap = Math.max(4, Math.floor(n * 0.4));
  let bestShift = 0;
  let bestScore = -1;
  for (let s = 0; s <= limit; s++) {
    const len = n - s;
    if (len < minOverlap) break;
    let sumA = 0;
    let sumB = 0;
    for (let y = 0; y < len; y++) {
      sumA += to[y];
      sumB += from[y + s];
    }
    const meanA = sumA / len;
    const meanB = sumB / len;
    let num = 0;
    let denA = 0;
    let denB = 0;
    for (let y = 0; y < len; y++) {
      const a = to[y] - meanA;
      const b = from[y + s] - meanB;
      num += a * b;
      denA += a * a;
      denB += b * b;
    }
    const denom = Math.sqrt(denA * denB);
    const ncc = denom > 1e-9 ? num / denom : 0;
    if (ncc > bestScore) {
      bestScore = ncc;
      bestShift = s;
    }
  }
  return { shift: bestShift, confidence: Math.max(0, bestScore) };
}

export type SweepAction = 'snap' | 'align' | 'advance' | 'slow' | 'too-far';

export interface SweepGateInput {
  /** No segment captured yet: only sharpness + width matter. */
  isFirst: boolean;
  /** Sharpness is at/near the recent peak (not motion-blurred). */
  sharp: boolean;
  /** The receipt fills the frame width (framing status 'good'). */
  framedWidth: boolean;
  /** Downward advance since the last snap, as a fraction of frame height. */
  advanceFraction: number;
  /** Confidence of the advance estimate (0..1). */
  confidence: number;
}

export interface SweepGateOptions {
  /** Advance at which the next segment is due (~1 - target = overlap kept). */
  targetAdvance?: number;
  /** Beyond this the overlap is too thin: risk of a gap, tell the user to back up. */
  maxAdvance?: number;
  /** Below this the advance estimate is not trustworthy. */
  minConfidence?: number;
}

/**
 * Decide what the sweep should do this frame. Pure so the reliability-critical
 * logic (when to snap, when a gap is forming) is unit tested exhaustively. The
 * caller maps the action to on-screen guidance and, on 'snap', captures a
 * full-resolution still.
 */
export function sweepGate(
  input: SweepGateInput,
  options: SweepGateOptions = {},
): SweepAction {
  const targetAdvance = options.targetAdvance ?? 0.35;
  const maxAdvance = options.maxAdvance ?? 0.55;
  const minConfidence = options.minConfidence ?? 0.45;

  if (input.isFirst) {
    return input.sharp && input.framedWidth ? 'snap' : 'align';
  }
  // Lost tracking (too fast / featureless): hold steady so we can re-lock rather
  // than trust a bogus advance and risk a gap.
  if (input.confidence < minConfidence) return 'slow';
  // Overshot the overlap window: a gap is forming, recover by backing up.
  if (input.advanceFraction > maxAdvance) return 'too-far';
  // Not far enough yet: keep panning (nudge to slow down if it is blurring).
  if (input.advanceFraction < targetAdvance) {
    return input.sharp ? 'advance' : 'slow';
  }
  // In the snap window: take it if the frame is sharp and well framed.
  if (input.sharp && input.framedWidth) return 'snap';
  return 'slow';
}
