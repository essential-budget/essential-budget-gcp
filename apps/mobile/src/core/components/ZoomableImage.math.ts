/**
 * Pure pan/zoom transform math for ZoomableImage. Kept dependency-free and side
 * effect free so the fiddly bits (pan clamping, zoom-toward-a-point) are unit
 * tested without a DOM / real gestures.
 *
 * Conventions: the transform is `translate(tx, ty) scale(scale)` applied to a
 * centered element (transform-origin: center). `tx`/`ty` are in CSS pixels.
 * A "point" passed to zoomToPoint is measured from the container CENTER
 * (px = clientX - containerLeft - containerWidth / 2, etc.).
 */

export interface Transform {
  scale: number;
  tx: number;
  ty: number;
}

export const IDENTITY: Transform = { scale: 1, tx: 0, ty: 0 };

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampScale(
  scale: number,
  minScale: number,
  maxScale: number,
): number {
  return clamp(scale, minScale, maxScale);
}

/**
 * Largest |tx|,|ty| that keeps the scaled image covering the container without
 * revealing empty space past its edges. baseW/baseH are the image's rendered
 * size at scale 1 (the element box, which equals the visible image when it is
 * sized with max-width/height and no letterboxing).
 */
export function panBounds(
  scale: number,
  baseW: number,
  baseH: number,
  containerW: number,
  containerH: number,
): { maxX: number; maxY: number } {
  return {
    maxX: Math.max(0, (baseW * scale - containerW) / 2),
    maxY: Math.max(0, (baseH * scale - containerH) / 2),
  };
}

/** Clamp a transform's pan so the image edges never leave the container. */
export function clampPan(
  t: Transform,
  baseW: number,
  baseH: number,
  containerW: number,
  containerH: number,
): Transform {
  const { maxX, maxY } = panBounds(
    t.scale,
    baseW,
    baseH,
    containerW,
    containerH,
  );
  return {
    scale: t.scale,
    tx: clamp(t.tx, -maxX, maxX),
    ty: clamp(t.ty, -maxY, maxY),
  };
}

/**
 * Re-scale from `old.scale` to `newScale` while keeping the screen point fixed
 * (so the image grows out of the pinch midpoint / double-tap / cursor instead of
 * the center). `point` is relative to the container center. Pan is NOT clamped
 * here - the caller clamps once it knows the element + container sizes.
 */
export function zoomToPoint(
  point: { x: number; y: number },
  old: Transform,
  newScale: number,
): Transform {
  const ratio = newScale / old.scale;
  return {
    scale: newScale,
    tx: point.x * (1 - ratio) + old.tx * ratio,
    ty: point.y * (1 - ratio) + old.ty * ratio,
  };
}

/** Distance between two points (pinch span). */
export function distance(
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Midpoint of two points (pinch focus). */
export function midpoint(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Whether a single-pointer drag from `start` to `end` (at resting scale) is a
 * deliberate downward swipe-to-close: it travels at least `threshold` px DOWN
 * and drifts no more than `horizontalGuard` px sideways, so a horizontal swipe,
 * a short nudge, or a diagonal pan never counts. The caller gates on scale and
 * pointer count; this is only the geometry.
 */
export function isSwipeDown(
  start: { x: number; y: number },
  end: { x: number; y: number },
  {
    threshold = 80,
    horizontalGuard = 60,
  }: {
    threshold?: number;
    horizontalGuard?: number;
  } = {},
): boolean {
  const dy = end.y - start.y;
  const dx = Math.abs(end.x - start.x);
  return dy >= threshold && dx <= horizontalGuard;
}
