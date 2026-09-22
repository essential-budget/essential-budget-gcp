/**
 * Shared luminance helper for receipt frame analysis (framing, auto-crop,
 * quality checks). The name is historical: it used to hold the long-receipt
 * sweep gate, which was removed when that capture mode was dropped.
 */

export interface GrayFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Rec. 601 luminance of the RGBA pixel at byte offset `i`. */
export function luma(data: Uint8ClampedArray, i: number): number {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}
