/**
 * A pinch-to-zoom / pan image viewer. Two-finger pinch zooms toward the pinch
 * midpoint, one finger pans once zoomed, double-tap toggles zoom, and the mouse
 * wheel zooms toward the cursor (desktop). The transform is applied straight to
 * the element via a ref (no React state per gesture frame) to stay smooth; the
 * fiddly pan/zoom math lives in ZoomableImage.math.ts and is unit tested there.
 *
 * Used by the full-screen receipt viewer and the camera capture-review step so a
 * user can inspect that a receipt photo is actually in focus.
 */

import React, { useCallback, useEffect, useRef } from 'react';
import {
  type Transform,
  IDENTITY,
  clampScale,
  clampPan,
  zoomToPoint,
  distance,
  isSwipeDown,
} from './ZoomableImage.math';
import './ZoomableImage.scss';

interface ZoomableImageProps {
  src: string;
  alt?: string;
  className?: string;
  minScale?: number;
  maxScale?: number;
  doubleTapScale?: number;
  testId?: string;
  /**
   * Opt-in: a single-pointer downward swipe at resting scale (not zoomed, not a
   * pinch) fires this - the fullscreen receipt viewer passes `hideFullscreen`
   * so a flick-down closes it. Omitted elsewhere (e.g. capture review), so pan
   * and pinch stay the only gestures there.
   */
  onSwipeDown?: () => void;
}

const ZoomableImage: React.FC<ZoomableImageProps> = ({
  src,
  alt = '',
  className,
  minScale = 1,
  maxScale = 6,
  doubleTapScale = 2.5,
  testId,
  onSwipeDown,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const transformRef = useRef<Transform>({ ...IDENTITY });
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startMid: { x: number; y: number };
    startT: Transform;
  } | null>(null);
  const lastPan = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  // Where a single-pointer, resting-scale drag began (null when a swipe-close
  // is not a candidate: no handler, zoomed in, or a second finger is down).
  const swipeStart = useRef<{ x: number; y: number } | null>(null);

  const apply = useCallback((animate = false) => {
    const img = imgRef.current;
    if (!img) return;
    const { scale, tx, ty } = transformRef.current;
    img.style.transition = animate ? 'transform 200ms ease-out' : '';
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    const c = containerRef.current;
    if (c) c.style.cursor = scale > 1.001 ? 'grab' : 'auto';
  }, []);

  const dims = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    return {
      cw: rect?.width ?? 0,
      ch: rect?.height ?? 0,
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
      baseW: imgRef.current?.offsetWidth ?? 0,
      baseH: imgRef.current?.offsetHeight ?? 0,
    };
  }, []);

  const toCenter = useCallback(
    (clientX: number, clientY: number) => {
      const { cw, ch, left, top } = dims();
      return { x: clientX - left - cw / 2, y: clientY - top - ch / 2 };
    },
    [dims],
  );

  const setTransform = useCallback(
    (t: Transform, animate = false) => {
      const { baseW, baseH, cw, ch } = dims();
      transformRef.current = clampPan(t, baseW, baseH, cw, ch);
      apply(animate);
    },
    [apply, dims],
  );

  const toggleDoubleTap = useCallback(
    (clientX: number, clientY: number) => {
      const cur = transformRef.current;
      if (cur.scale > 1.01) {
        setTransform({ ...IDENTITY }, true);
      } else {
        setTransform(
          zoomToPoint(toCenter(clientX, clientY), cur, doubleTapScale),
          true,
        );
      }
    },
    [setTransform, toCenter, doubleTapScale],
  );

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      containerRef.current?.setPointerCapture?.(e.pointerId);
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...pointers.current.values()];
      if (pts.length === 2) {
        pinchRef.current = {
          startDist: distance(pts[0], pts[1]),
          startMid: toCenter(
            (pts[0].x + pts[1].x) / 2,
            (pts[0].y + pts[1].y) / 2,
          ),
          startT: { ...transformRef.current },
        };
        lastPan.current = null;
        // A second finger turns this into a pinch, never a swipe-close.
        swipeStart.current = null;
        return;
      }
      lastPan.current = { x: e.clientX, y: e.clientY };
      // A resting-scale single-pointer drag is a swipe-close candidate.
      swipeStart.current =
        onSwipeDown && transformRef.current.scale <= 1.01
          ? { x: e.clientX, y: e.clientY }
          : null;
      // Double-tap: two quick taps close together toggle zoom.
      const now = Date.now();
      const prev = lastTap.current;
      if (
        prev &&
        now - prev.t < 300 &&
        Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 30
      ) {
        toggleDoubleTap(e.clientX, e.clientY);
        lastTap.current = null;
      } else {
        lastTap.current = { t: now, x: e.clientX, y: e.clientY };
      }
    },
    [toCenter, toggleDoubleTap, onSwipeDown],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...pointers.current.values()];
      if (pts.length === 2 && pinchRef.current) {
        const { startDist, startMid, startT } = pinchRef.current;
        const curDist = distance(pts[0], pts[1]);
        const curMid = toCenter(
          (pts[0].x + pts[1].x) / 2,
          (pts[0].y + pts[1].y) / 2,
        );
        const newScale = clampScale(
          startT.scale * (curDist / (startDist || 1)),
          minScale,
          maxScale,
        );
        const zoomed = zoomToPoint(startMid, startT, newScale);
        // Follow the midpoint so the pinch can pan as it zooms.
        zoomed.tx += curMid.x - startMid.x;
        zoomed.ty += curMid.y - startMid.y;
        setTransform(zoomed);
      } else if (
        pts.length === 1 &&
        lastPan.current &&
        transformRef.current.scale > 1
      ) {
        const dx = e.clientX - lastPan.current.x;
        const dy = e.clientY - lastPan.current.y;
        lastPan.current = { x: e.clientX, y: e.clientY };
        const cur = transformRef.current;
        setTransform({ scale: cur.scale, tx: cur.tx + dx, ty: cur.ty + dy });
      }
    },
    [toCenter, setTransform, minScale, maxScale],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      pointers.current.delete(e.pointerId);
      containerRef.current?.releasePointerCapture?.(e.pointerId);
      const pts = [...pointers.current.values()];
      if (pts.length < 2) pinchRef.current = null;
      if (pts.length === 1) lastPan.current = { x: pts[0].x, y: pts[0].y };
      if (pts.length === 0) {
        lastPan.current = null;
        // Downward swipe-to-close (opt-in): the last pointer lifted after a
        // deliberate downward drag at resting scale. Checked before the
        // snap-back so a close gesture never doubles as a pan reset.
        const start = swipeStart.current;
        swipeStart.current = null;
        if (
          start &&
          onSwipeDown &&
          transformRef.current.scale <= 1.01 &&
          isSwipeDown(start, { x: e.clientX, y: e.clientY })
        ) {
          onSwipeDown();
          return;
        }
        if (transformRef.current.scale < minScale) {
          setTransform({ ...IDENTITY }, true);
        }
      }
    },
    [setTransform, minScale, onSwipeDown],
  );

  // Wheel zoom (desktop). A non-passive listener so preventDefault stops the page
  // from scrolling under the gesture.
  useEffect(() => {
    const c = containerRef.current;
    if (!c) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = transformRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const newScale = clampScale(cur.scale * factor, minScale, maxScale);
      setTransform(zoomToPoint(toCenter(e.clientX, e.clientY), cur, newScale));
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  }, [setTransform, toCenter, minScale, maxScale]);

  // Reset when the image changes.
  useEffect(() => {
    transformRef.current = { ...IDENTITY };
    apply(false);
  }, [src, apply]);

  return (
    <div
      ref={containerRef}
      className={`zoomable-image ${className ?? ''}`.trim()}
      data-testid={testId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        className="zoomable-image__img"
        draggable={false}
      />
    </div>
  );
};

export default ZoomableImage;
