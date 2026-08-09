/**
 * Unit tests: the pre-upload receipt quality gate (v2 pricing P2, decision
 * D4). The DOM frame reader is injected (the seam analysisFrame provides);
 * the REAL heuristics run over tiny synthetic frames, so these tests pin the
 * wiring end to end: scope rules (PDF/rasterized/imageless pass through),
 * fail-open on no frame, the cut-off flag difference between single scans and
 * long-receipt segments, and the exact guidance copy.
 */

import { describe, it, expect, vi } from 'vitest';
import type { GrayFrame } from './sweepScan';
import type {
  CapturedReceiptImage,
  PreparedReceipt,
} from '../hooks/useReceiptCapture';
import {
  checkReceiptImageQuality,
  screenPreparedReceipts,
  screenLongReceiptSegments,
  receiptQualityRejectionMessage,
  longReceiptQualityMessage,
  RECEIPT_QUALITY_GUIDANCE,
  type AnalysisFrameReader,
} from './receiptQualityGate';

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

/** Sharp receipt on a table, well framed -> passes every check. */
const GOOD = makeFrame(120, 160, (x, y) => {
  const onPaper = y >= 20 && y < 140 && x >= 36 && x < 84;
  if (!onPaper) return 40;
  return y % 8 === 4 && x >= 44 && x < 76 ? 20 : 230;
});
/** No crisp edges anywhere -> blurry. */
const BLURRY = makeFrame(120, 160, (_x, y) => Math.round((y / 160) * 200));
/** Sharp receipt whose paper runs off the top -> cut-off (single scans only). */
const CUT_OFF = makeFrame(120, 160, (x, y) => {
  const onPaper = y < 110 && x >= 36 && x < 84;
  if (!onPaper) return 40;
  return y % 8 === 4 && x >= 44 && x < 76 ? 20 : 230;
});

/** Frame reader keyed by base64 marker; 'unreadable' yields no frame. */
function readerFor() {
  const read: AnalysisFrameReader = async (base64: string) => {
    if (base64 === 'good') return GOOD;
    if (base64 === 'blurry') return BLURRY;
    if (base64 === 'cut-off') return CUT_OFF;
    return null;
  };
  return vi.fn(read);
}

function image(base64: string): CapturedReceiptImage {
  return { base64, mimeType: 'image/jpeg' };
}
function prepared(
  base64: string,
  extra: Partial<PreparedReceipt> = {},
): PreparedReceipt {
  return { images: [image(base64)], src: 'file', ...extra };
}

describe('checkReceiptImageQuality', () => {
  it('returns the issue for a bad image and null for a good one', async () => {
    const read = readerFor();
    expect(await checkReceiptImageQuality(image('blurry'), true, read)).toBe(
      'blurry',
    );
    expect(
      await checkReceiptImageQuality(image('good'), true, read),
    ).toBeNull();
  });

  it('fails open when no frame can be read', async () => {
    expect(
      await checkReceiptImageQuality(image('unreadable'), true, readerFor()),
    ).toBeNull();
  });
});

describe('screenPreparedReceipts', () => {
  it('drops bad photos, keeps good ones in order, and collects the issues', async () => {
    const { accepted, rejected } = await screenPreparedReceipts(
      [prepared('good'), prepared('blurry'), prepared('cut-off')],
      readerFor(),
    );
    expect(accepted.map((r) => r.images[0].base64)).toEqual(['good']);
    expect(rejected).toEqual(['blurry', 'cut-off']);
  });

  it('never checks PDFs, rasterized PDF pages, or imageless entries', async () => {
    const read = readerFor();
    const pdf = prepared('blurry', { pdfBase64: 'PDFDOC' });
    const rasterized = prepared('blurry', { distinctPages: true });
    const imageless: PreparedReceipt = { images: [], src: 'file' };
    const { accepted, rejected } = await screenPreparedReceipts(
      [pdf, rasterized, imageless],
      read,
    );
    expect(accepted).toEqual([pdf, rasterized, imageless]);
    expect(rejected).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it('fails open (accepts) when a frame cannot be read', async () => {
    const { accepted, rejected } = await screenPreparedReceipts(
      [prepared('unreadable')],
      readerFor(),
    );
    expect(accepted).toHaveLength(1);
    expect(rejected).toEqual([]);
  });
});

describe('screenLongReceiptSegments', () => {
  it('rejects the capture on the first blurred segment', async () => {
    expect(
      await screenLongReceiptSegments(
        [image('good'), image('blurry')],
        readerFor(),
      ),
    ).toBe('blurry');
  });

  it('does NOT apply the cut-off check to segments (they clip by design)', async () => {
    expect(
      await screenLongReceiptSegments([image('cut-off')], readerFor()),
    ).toBeNull();
  });

  it('passes a clean capture', async () => {
    expect(
      await screenLongReceiptSegments(
        [image('good'), image('good')],
        readerFor(),
      ),
    ).toBeNull();
  });
});

describe('guidance copy', () => {
  it('gives issue-specific retake guidance for a single photo', () => {
    expect(receiptQualityRejectionMessage(['blurry'], 1)).toBe(
      RECEIPT_QUALITY_GUIDANCE.blurry,
    );
    expect(receiptQualityRejectionMessage(['glare'], 1)).toBe(
      RECEIPT_QUALITY_GUIDANCE.glare,
    );
    expect(receiptQualityRejectionMessage(['cut-off'], 1)).toBe(
      RECEIPT_QUALITY_GUIDANCE['cut-off'],
    );
  });

  it('summarizes a uniform multi-photo rejection with tailored guidance', () => {
    expect(receiptQualityRejectionMessage(['blurry', 'blurry'], 5)).toBe(
      '2 of 5 photos are too blurry to read and were skipped. Hold the phone steady and retake them.',
    );
    expect(receiptQualityRejectionMessage(['glare'], 3)).toBe(
      '1 of 3 photos are washed out by glare and were skipped. Retake them away from direct light.',
    );
    expect(receiptQualityRejectionMessage(['cut-off', 'cut-off'], 4)).toBe(
      '2 of 4 photos are cutting off part of the receipt and were skipped. Retake them with the whole receipt inside the frame.',
    );
  });

  it('summarizes a mixed multi-photo rejection generically', () => {
    expect(receiptQualityRejectionMessage(['blurry', 'glare'], 4)).toBe(
      '2 of 4 photos are blurry, washed out by glare, or cut off, and were skipped. Retake them with steady focus and the whole receipt inside the frame.',
    );
  });

  it('returns an empty message when nothing was rejected', () => {
    expect(receiptQualityRejectionMessage([], 3)).toBe('');
  });

  it('phrases long-receipt rejections per issue', () => {
    expect(longReceiptQualityMessage('blurry')).toContain('too blurry');
    expect(longReceiptQualityMessage('glare')).toContain('Glare');
    expect(longReceiptQualityMessage('cut-off')).toContain('full width');
  });
});
