/**
 * Pre-upload photo-quality gate for receipts (v2 pricing P2, decision D4):
 * the seam the upload flows call just before a photo would be uploaded.
 * Orchestrates analysisFrame (DOM rasterize) + receiptQualityCheck (pure
 * heuristics) over prepared receipts, and owns the user-facing retake
 * guidance copy.
 *
 * Scope rules:
 *   - PDFs and rasterized PDF pages are never checked (they are renders, not
 *     photos).
 *   - Single scans get the full check (blur, glare, cut-off).
 *   - Long-receipt segments skip the cut-off check: each part intentionally
 *     clips the receipt top/bottom, that is what a segment IS.
 *   - No frame (decode/canvas unavailable) = no verdict: fail open, the
 *     upload proceeds. The gate saves scans; it must never strand one.
 */

import type {
  CapturedReceiptImage,
  PreparedReceipt,
} from '../hooks/useReceiptCapture';
import { imageToAnalysisFrame } from './analysisFrame';
import {
  assessReceiptFrameQuality,
  type ReceiptQualityIssue,
} from './receiptQualityCheck';
import type { GrayFrame } from './sweepScan';

/** Injectable frame reader (analysisFrame.imageToAnalysisFrame in prod). */
export type AnalysisFrameReader = (
  base64: string,
  mimeType: string,
) => Promise<GrayFrame | null>;

/**
 * Quality-check one captured/picked image. `checkCutOff` false for
 * long-receipt segments (see module header). Null = acceptable (or not
 * judgeable, which fails open).
 */
export async function checkReceiptImageQuality(
  image: CapturedReceiptImage,
  checkCutOff: boolean,
  readFrame: AnalysisFrameReader = imageToAnalysisFrame,
): Promise<ReceiptQualityIssue | null> {
  const frame = await readFrame(image.base64, image.mimeType);
  if (!frame) return null;
  return assessReceiptFrameQuality(frame, { checkCutOff });
}

export interface ScreenedReceipts {
  /** The receipts that passed (or were out of scope) in original order. */
  accepted: PreparedReceipt[];
  /** One issue per rejected receipt. */
  rejected: ReceiptQualityIssue[];
}

/**
 * Screen a set of prepared receipts before upload: obviously bad photos are
 * dropped (with their issues collected for the guidance toast), everything
 * else passes through untouched. PDFs, rasterized PDF pages, and imageless
 * entries are out of scope and always pass through.
 */
export async function screenPreparedReceipts(
  prepared: PreparedReceipt[],
  readFrame: AnalysisFrameReader = imageToAnalysisFrame,
): Promise<ScreenedReceipts> {
  const accepted: PreparedReceipt[] = [];
  const rejected: ReceiptQualityIssue[] = [];
  for (const receipt of prepared) {
    const first = receipt.images[0];
    if (!first || receipt.pdfBase64 || receipt.distinctPages) {
      accepted.push(receipt);
      continue;
    }
    const issue = await checkReceiptImageQuality(first, true, readFrame);
    if (issue) rejected.push(issue);
    else accepted.push(receipt);
  }
  return { accepted, rejected };
}

/**
 * Screen the segments of ONE long receipt (manual parts or sweep). Cut-off is
 * not checked (segments clip by design); the first blur/glare issue rejects
 * the whole capture, since the merged parse needs every part readable.
 */
export async function screenLongReceiptSegments(
  segments: CapturedReceiptImage[],
  readFrame: AnalysisFrameReader = imageToAnalysisFrame,
): Promise<ReceiptQualityIssue | null> {
  for (const segment of segments) {
    const issue = await checkReceiptImageQuality(segment, false, readFrame);
    if (issue) return issue;
  }
  return null;
}

/** Single-photo retake guidance, keyed by the rejection issue. */
export const RECEIPT_QUALITY_GUIDANCE: Record<ReceiptQualityIssue, string> = {
  blurry:
    'That photo is too blurry to read. Hold the phone steady, tap the receipt to focus, then retake it.',
  glare:
    'Bright glare is washing out the receipt. Retake the photo away from direct light, without the flash.',
  'cut-off':
    'Part of the receipt is outside the photo. Retake it with the whole receipt inside the frame.',
};

/** Multi-photo (some skipped) guidance, keyed by the uniform issue. */
const MULTI_GUIDANCE: Record<ReceiptQualityIssue, (n: string) => string> = {
  blurry: (n) =>
    `${n} too blurry to read and were skipped. Hold the phone steady and retake them.`,
  glare: (n) =>
    `${n} washed out by glare and were skipped. Retake them away from direct light.`,
  'cut-off': (n) =>
    `${n} cutting off part of the receipt and were skipped. Retake them with the whole receipt inside the frame.`,
};

/**
 * The toast for rejected photos in a pick/drop of `total` photos: specific
 * guidance for a single photo, an issue-tailored (or mixed) summary when a
 * multi-select had photos skipped.
 */
export function receiptQualityRejectionMessage(
  rejected: ReceiptQualityIssue[],
  total: number,
): string {
  if (rejected.length === 0) return '';
  if (total === 1) return RECEIPT_QUALITY_GUIDANCE[rejected[0]];
  const counts = `${rejected.length} of ${total} photos are`;
  const uniform = rejected.every((issue) => issue === rejected[0]);
  if (uniform) return MULTI_GUIDANCE[rejected[0]](counts);
  return `${counts} blurry, washed out by glare, or cut off, and were skipped. Retake them with steady focus and the whole receipt inside the frame.`;
}

/** The toast when a long-receipt capture is rejected. */
export function longReceiptQualityMessage(issue: ReceiptQualityIssue): string {
  if (issue === 'glare') {
    return 'Glare is washing out one of the long receipt photos. Retake the long receipt away from direct light.';
  }
  if (issue === 'cut-off') {
    return 'Part of the receipt is outside one of the photos. Retake the long receipt with its full width in the frame.';
  }
  return 'One of the long receipt photos is too blurry to read. Retake the long receipt, holding the phone steady for each part.';
}
