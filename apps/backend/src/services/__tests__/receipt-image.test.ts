/**
 * Unit Tests: receipt image hashing (receipt plan 1, 10.1 Phase 2:
 * fingerprint + phash helpers). Uses sharp-generated images, no Storage.
 */

import { describe, it, expect } from 'bun:test';
import sharp from 'sharp';
import {
  computeImageDHash,
  dHashDistance,
  processReceiptImage,
  receiptImagePaths,
  PHASH_DUPLICATE_DISTANCE,
} from '../receipt-image.service';

async function gradientImage(
  width: number,
  height: number,
  seed = 0,
): Promise<Buffer> {
  const channels = 3;
  const data = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      data[i] = (x * 7 + seed * 50) % 256;
      data[i + 1] = (y * 5 + seed * 80) % 256;
      data[i + 2] = (x + y + seed * 110) % 256;
    }
  }
  return sharp(data, { raw: { width, height, channels } }).jpeg().toBuffer();
}

describe('computeImageDHash', () => {
  it('returns 16 hex chars and is deterministic', async () => {
    const img = await gradientImage(200, 300);
    const h1 = await computeImageDHash(img);
    const h2 = await computeImageDHash(img);
    expect(h1).toMatch(/^[0-9a-f]{16}$/);
    expect(h1).toBe(h2);
  });

  it('re-encoding the same image stays within the duplicate threshold', async () => {
    const img = await gradientImage(200, 300);
    const reencoded = await sharp(img).jpeg({ quality: 50 }).toBuffer();
    const distance = dHashDistance(
      await computeImageDHash(img),
      await computeImageDHash(reencoded),
    );
    expect(distance).toBeLessThanOrEqual(PHASH_DUPLICATE_DISTANCE);
  });

  it('different images exceed the duplicate threshold', async () => {
    const a = await computeImageDHash(await gradientImage(200, 300, 0));
    const b = await computeImageDHash(await gradientImage(200, 300, 3));
    expect(dHashDistance(a, b)).toBeGreaterThan(PHASH_DUPLICATE_DISTANCE);
  });
});

describe('dHashDistance', () => {
  it('identical hashes are 0; single-bit flips count', () => {
    expect(dHashDistance('00000000000000ff', '00000000000000ff')).toBe(0);
    expect(dHashDistance('0000000000000000', '0000000000000001')).toBe(1);
    expect(dHashDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
  });
});

describe('processReceiptImage', () => {
  it('re-encodes, thumbnails, and hashes', async () => {
    const raw = await gradientImage(2600, 3400);
    const processed = await processReceiptImage(raw);

    expect(processed.mimeType).toBe('image/jpeg');
    expect(processed.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(processed.phash).toMatch(/^[0-9a-f]{16}$/);

    const meta = await sharp(processed.imageBuffer).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(2000);
    const thumbMeta = await sharp(processed.thumbnailBuffer).metadata();
    expect(thumbMeta.width!).toBeLessThanOrEqual(320);
  });

  it('sha256 covers the RAW upload bytes (re-picking the same file dedups)', async () => {
    const raw = await gradientImage(800, 1200);
    const a = await processReceiptImage(raw);
    const b = await processReceiptImage(raw);
    expect(a.sha256).toBe(b.sha256);
  });
});

describe('receiptImagePaths', () => {
  it('canonical layout: receipts/{budgetId}/{receiptId}(.jpg|_thumb.jpg)', () => {
    const paths = receiptImagePaths('b-1', 'r-1');
    expect(paths.imagePath).toBe('receipts/b-1/r-1.jpg');
    expect(paths.thumbnailPath).toBe('receipts/b-1/r-1_thumb.jpg');
  });
});

describe('receiptSegmentPaths (long receipts)', () => {
  it('derives canonical segment paths from the count', async () => {
    const { receiptSegmentPaths } = await import('../receipt-image.service');
    expect(receiptSegmentPaths('b-1', 'r-1', 1)).toEqual([
      'receipts/b-1/r-1.jpg',
    ]);
    expect(receiptSegmentPaths('b-1', 'r-1', 3)).toEqual([
      'receipts/b-1/r-1.jpg',
      'receipts/b-1/r-1_seg2.jpg',
      'receipts/b-1/r-1_seg3.jpg',
    ]);
  });
});

describe('receiptSegmentObjectPath (segment selection)', () => {
  it('selects a valid in-range segment', async () => {
    const { receiptSegmentObjectPath } = await import(
      '../receipt-image.service'
    );
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '1')).toBe(
      'receipts/b-1/r-1.jpg',
    );
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '2')).toBe(
      'receipts/b-1/r-1_seg2.jpg',
    );
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '3')).toBe(
      'receipts/b-1/r-1_seg3.jpg',
    );
  });

  it('defaults to the primary photo when no segment is requested', async () => {
    const { receiptSegmentObjectPath } = await import(
      '../receipt-image.service'
    );
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, undefined)).toBe(
      'receipts/b-1/r-1.jpg',
    );
  });

  it('clamps out-of-range, non-integer, and hostile values to segment 1', async () => {
    const { receiptSegmentObjectPath } = await import(
      '../receipt-image.service'
    );
    const primary = 'receipts/b-1/r-1.jpg';
    // Beyond the stored count, zero/negative, non-integer, and garbage all fall
    // back to the primary rather than deriving an out-of-bounds or foreign path.
    expect(receiptSegmentObjectPath('b-1', 'r-1', 2, '3')).toBe(primary);
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '0')).toBe(primary);
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '-1')).toBe(primary);
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '2.5')).toBe(primary);
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, 'abc')).toBe(primary);
    expect(receiptSegmentObjectPath('b-1', 'r-1', 3, '../../etc')).toBe(
      primary,
    );
  });
});
