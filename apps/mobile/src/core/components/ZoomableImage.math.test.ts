import { it, expect } from 'vitest';
import {
  clamp,
  clampScale,
  panBounds,
  clampPan,
  zoomToPoint,
  distance,
  midpoint,
  isSwipeDown,
  IDENTITY,
} from './ZoomableImage.math';

it('clamp / clampScale bound a value to a range', () => {
  expect(clamp(5, 0, 10)).toBe(5);
  expect(clamp(-1, 0, 10)).toBe(0);
  expect(clamp(11, 0, 10)).toBe(10);
  expect(clampScale(0.3, 1, 5)).toBe(1);
  expect(clampScale(9, 1, 5)).toBe(5);
});

it('panBounds: no pan at scale 1, half the overflow at higher scale', () => {
  // Image exactly fills the container -> nothing to pan at 1x.
  expect(panBounds(1, 400, 600, 400, 600)).toEqual({ maxX: 0, maxY: 0 });
  // At 2x a 400x600 image in a 400x600 box overflows by 400x600 -> half each side.
  expect(panBounds(2, 400, 600, 400, 600)).toEqual({ maxX: 200, maxY: 300 });
  // A smaller-than-container image still cannot pan until it overflows.
  expect(panBounds(1, 200, 200, 400, 600)).toEqual({ maxX: 0, maxY: 0 });
});

it('clampPan keeps the image edges inside the container', () => {
  const t = { scale: 2, tx: 999, ty: -999 };
  const clamped = clampPan(t, 400, 600, 400, 600);
  expect(clamped).toEqual({ scale: 2, tx: 200, ty: -300 });
});

it('zoomToPoint keeps the gesture point fixed on screen', () => {
  // Zoom 1x -> 2x focused at screen point (100, 0) from center.
  const next = zoomToPoint({ x: 100, y: 0 }, IDENTITY, 2);
  expect(next).toEqual({ scale: 2, tx: -100, ty: 0 });
  // The content that was under x=100 is still under x=100: tx + scale*c, where
  // c = (100 - oldTx)/oldScale = 100. => -100 + 2*100 = 100.
  const screenX = next.tx + next.scale * 100;
  expect(screenX).toBe(100);
});

it('zoomToPoint centered (point 0,0) just scales in place', () => {
  expect(zoomToPoint({ x: 0, y: 0 }, { scale: 2, tx: 30, ty: -10 }, 3)).toEqual(
    {
      scale: 3,
      tx: 45,
      ty: -15,
    },
  );
});

it('distance / midpoint compute pinch span and focus', () => {
  expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  expect(midpoint({ x: 0, y: 0 }, { x: 10, y: 20 })).toEqual({ x: 5, y: 10 });
});

it('isSwipeDown accepts a long, mostly-vertical downward drag', () => {
  expect(isSwipeDown({ x: 100, y: 100 }, { x: 108, y: 220 })).toBe(true);
});

it('isSwipeDown rejects a short downward drag (below threshold)', () => {
  expect(isSwipeDown({ x: 100, y: 100 }, { x: 100, y: 150 })).toBe(false);
});

it('isSwipeDown rejects a mostly-horizontal swipe even when far', () => {
  // Drifts 120px sideways -> past the horizontal guard, so not a close gesture.
  expect(isSwipeDown({ x: 100, y: 100 }, { x: 220, y: 190 })).toBe(false);
});

it('isSwipeDown rejects an upward drag', () => {
  expect(isSwipeDown({ x: 100, y: 200 }, { x: 100, y: 80 })).toBe(false);
});

it('isSwipeDown honors custom threshold / guard', () => {
  expect(isSwipeDown({ x: 0, y: 0 }, { x: 0, y: 50 }, { threshold: 40 })).toBe(
    true,
  );
  expect(
    isSwipeDown({ x: 0, y: 0 }, { x: 30, y: 100 }, { horizontalGuard: 20 }),
  ).toBe(false);
});
