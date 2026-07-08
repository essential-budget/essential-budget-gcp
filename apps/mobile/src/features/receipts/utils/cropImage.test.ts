import { describe, it, expect } from 'vitest';
import {
  FULL_CROP,
  DEFAULT_CROP_RECT,
  MIN_CROP_FRACTION,
  isFullCrop,
  clampCropRect,
  moveCropRect,
  resizeCropCorner,
  cropRectToPixels,
  computeContainBox,
  type CropRect,
} from './cropImage';

describe('isFullCrop', () => {
  it('treats the full frame (and near-full within slop) as no crop', () => {
    expect(isFullCrop(FULL_CROP)).toBe(true);
    expect(isFullCrop({ x: 0.001, y: 0.002, w: 0.999, h: 0.998 })).toBe(true);
  });

  it('treats any real inset as a crop', () => {
    expect(isFullCrop(DEFAULT_CROP_RECT)).toBe(false);
    expect(isFullCrop({ x: 0.05, y: 0, w: 0.95, h: 1 })).toBe(false);
  });
});

describe('clampCropRect', () => {
  it('keeps the rect inside the image', () => {
    const c = clampCropRect({ x: -0.2, y: -0.5, w: 2, h: 2 });
    expect(c.x).toBe(0);
    expect(c.y).toBe(0);
    expect(c.x + c.w).toBeLessThanOrEqual(1);
    expect(c.y + c.h).toBeLessThanOrEqual(1);
  });

  it('enforces the minimum side', () => {
    const c = clampCropRect({ x: 0.5, y: 0.5, w: 0.0001, h: 0.0001 });
    expect(c.w).toBeGreaterThanOrEqual(MIN_CROP_FRACTION);
    expect(c.h).toBeGreaterThanOrEqual(MIN_CROP_FRACTION);
    // Still on the image even after growing to the minimum.
    expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('moveCropRect', () => {
  it('shifts by a normalized delta and preserves size', () => {
    const start: CropRect = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const moved = moveCropRect(start, 0.1, -0.05);
    expect(moved.x).toBeCloseTo(0.3);
    expect(moved.y).toBeCloseTo(0.15);
    expect(moved.w).toBe(0.4);
    expect(moved.h).toBe(0.4);
  });

  it('stops at the border instead of moving off the image', () => {
    const start: CropRect = { x: 0.7, y: 0.7, w: 0.3, h: 0.3 };
    const moved = moveCropRect(start, 0.5, 0.5);
    expect(moved.x).toBeCloseTo(0.7); // 1 - w
    expect(moved.y).toBeCloseTo(0.7);
    expect(moved.w).toBe(0.3);
  });
});

describe('resizeCropCorner', () => {
  it('moves only the dragged corner, pinning the opposite one', () => {
    const start: CropRect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    const r = resizeCropCorner(start, 'nw', 0.1, 0.1);
    // NW corner moved in; SE corner (0.8, 0.8) unchanged.
    expect(r.x).toBeCloseTo(0.3);
    expect(r.y).toBeCloseTo(0.3);
    expect(r.x + r.w).toBeCloseTo(0.8);
    expect(r.y + r.h).toBeCloseTo(0.8);
  });

  it('grows from the SE corner without crossing the image edge', () => {
    const start: CropRect = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
    const r = resizeCropCorner(start, 'se', 0.9, 0.9);
    expect(r.x).toBeCloseTo(0.1); // NW pinned
    expect(r.y).toBeCloseTo(0.1);
    expect(r.x + r.w).toBeCloseTo(1); // clamped to the right edge
    expect(r.y + r.h).toBeCloseTo(1);
  });

  it('never lets a corner cross the opposite edge (no inversion)', () => {
    const start: CropRect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
    // Drag NW far past SE.
    const r = resizeCropCorner(start, 'nw', 2, 2);
    expect(r.w).toBeCloseTo(MIN_CROP_FRACTION);
    expect(r.h).toBeCloseTo(MIN_CROP_FRACTION);
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
  });
});

describe('computeContainBox', () => {
  it('height-constrains a tall portrait image (the divergence bug)', () => {
    // A tall capture in a short/wide viewport must fit by HEIGHT, not width.
    const box = computeContainBox(200, 400, 1000, 4000);
    // scale = min(200/1000=0.2, 400/4000=0.1) = 0.1
    expect(box).toEqual({ width: 100, height: 400 });
    // The box never exceeds the container on either axis.
    expect(box.width).toBeLessThanOrEqual(200);
    expect(box.height).toBeLessThanOrEqual(400);
  });

  it('width-constrains a wide landscape image', () => {
    const box = computeContainBox(400, 400, 4000, 1000);
    // scale = min(400/4000=0.1, 400/1000=0.4) = 0.1
    expect(box).toEqual({ width: 400, height: 100 });
  });

  it('preserves the natural aspect ratio', () => {
    const box = computeContainBox(300, 600, 1000, 4000);
    expect(box.width / box.height).toBeCloseTo(1000 / 4000);
  });

  it('returns a zero box before layout or decode (non-positive inputs)', () => {
    expect(computeContainBox(0, 400, 1000, 4000)).toEqual({
      width: 0,
      height: 0,
    });
    expect(computeContainBox(200, 0, 1000, 4000)).toEqual({
      width: 0,
      height: 0,
    });
    expect(computeContainBox(200, 400, 0, 4000)).toEqual({
      width: 0,
      height: 0,
    });
    expect(computeContainBox(200, 400, 1000, 0)).toEqual({
      width: 0,
      height: 0,
    });
  });
});

describe('cropRectToPixels', () => {
  it('maps a normalized rect to integer source pixels', () => {
    const px = cropRectToPixels(
      { x: 0.25, y: 0.5, w: 0.5, h: 0.25 },
      1000,
      800,
    );
    expect(px).toEqual({ sx: 250, sy: 400, sw: 500, sh: 200 });
  });

  it('never reads outside the image bounds', () => {
    const px = cropRectToPixels({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 100, 100);
    expect(px.sx + px.sw).toBeLessThanOrEqual(100);
    expect(px.sy + px.sh).toBeLessThanOrEqual(100);
    expect(px.sw).toBeGreaterThanOrEqual(1);
    expect(px.sh).toBeGreaterThanOrEqual(1);
  });
});
