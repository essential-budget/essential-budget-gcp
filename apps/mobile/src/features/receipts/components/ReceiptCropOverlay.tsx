/**
 * Manual crop rectangle over a captured receipt photo (web camera review step).
 * The user drags the body to move the box or a corner to resize it; the box is
 * reported back as a normalized CropRect so the caller can crop the image before
 * upload. Purely presentational - it owns no crop state, it just turns pointer
 * drags into rect updates.
 *
 * The frame is sized in JS to the image's contain-fit box (computeContainBox) so
 * the crop rectangle, positioned in percentages of the frame, maps 1:1 to the
 * image content. A pure-CSS shrink-wrap does NOT work here: a percentage
 * `max-height` on the image cannot resolve against an auto-height frame, so a tall
 * portrait capture in a short viewport would leave the frame at its width-fit
 * height while the image overflowed and got clipped, and the normalized rect would
 * no longer match the pixels cropBlob reads. Drag math reads the frame's live pixel
 * size once per drag and works from the drag-start rect, so it never drifts.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeContainBox,
  moveCropRect,
  resizeCropCorner,
  type CropCorner,
  type CropRect,
} from '../utils/cropImage';
import './ReceiptCropOverlay.scss';

interface ReceiptCropOverlayProps {
  src: string;
  alt: string;
  rect: CropRect;
  onRectChange: (rect: CropRect) => void;
  testId?: string;
}

type DragMode = 'move' | CropCorner;

interface DragState {
  mode: DragMode;
  startClientX: number;
  startClientY: number;
  startRect: CropRect;
  frameWidth: number;
  frameHeight: number;
  pointerId: number;
  target: Element;
}

const CORNERS: CropCorner[] = ['nw', 'ne', 'sw', 'se'];

const ReceiptCropOverlay: React.FC<ReceiptCropOverlayProps> = ({
  src,
  alt,
  rect,
  onRectChange,
  testId = 'receipt-crop',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(
    null,
  );

  // Read the image's natural size once it has decoded. Covers the cached-image
  // case, where onLoad may not fire after the element mounts.
  const captureNatural = useCallback(() => {
    const img = imgRef.current;
    if (img?.naturalWidth && img.naturalHeight) {
      setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    }
  }, []);

  // Fit the frame to the image inside the current container. Sizing the frame (not
  // relying on CSS) is what keeps the crop rect matched to tall images.
  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container || !natural) return;
    const next = computeContainBox(
      container.clientWidth,
      container.clientHeight,
      natural.w,
      natural.h,
    );
    setBox(next.width > 0 && next.height > 0 ? next : null);
  }, [natural]);

  useEffect(() => {
    captureNatural();
  }, [src, captureNatural]);

  useEffect(() => {
    measure();
  }, [measure]);

  // Re-fit on viewport changes (rotation, split view, keyboard). The container is
  // always rendered, so the observer always has a target.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure]);

  const beginDrag = useCallback(
    (mode: DragMode, e: React.PointerEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      const frameBox = frame.getBoundingClientRect();
      if (!frameBox.width || !frameBox.height) return;
      // Stop the body's move-drag from also firing when a corner is grabbed, and
      // stop the browser from starting a text/image selection instead.
      e.preventDefault();
      e.stopPropagation();
      (e.target as Element).setPointerCapture?.(e.pointerId);
      dragRef.current = {
        mode,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect: rect,
        frameWidth: frameBox.width,
        frameHeight: frameBox.height,
        pointerId: e.pointerId,
        target: e.target as Element,
      };
    },
    [rect],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = (e.clientX - drag.startClientX) / drag.frameWidth;
      const dy = (e.clientY - drag.startClientY) / drag.frameHeight;
      const next =
        drag.mode === 'move'
          ? moveCropRect(drag.startRect, dx, dy)
          : resizeCropCorner(drag.startRect, drag.mode, dx, dy);
      onRectChange(next);
    },
    [onRectChange],
  );

  const endDrag = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.target.releasePointerCapture?.(drag.pointerId);
    dragRef.current = null;
  }, []);

  const rectStyle: React.CSSProperties = {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.w * 100}%`,
    height: `${rect.h * 100}%`,
  };

  // Until the image is measured, keep the frame invisible (auto size) rather than
  // showing a mismatched box; the container stays rendered for the observer.
  const frameStyle: React.CSSProperties = box
    ? { width: box.width, height: box.height }
    : { opacity: 0 };

  return (
    <div className="receipt-crop" ref={containerRef} data-testid={testId}>
      <div
        className="receipt-crop__frame"
        ref={frameRef}
        style={frameStyle}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <img
          className="receipt-crop__image"
          ref={imgRef}
          src={src}
          alt={alt}
          draggable={false}
          onLoad={captureNatural}
          data-testid={`${testId}-image`}
        />
        <div
          className="receipt-crop__rect"
          style={rectStyle}
          data-testid={`${testId}-rect`}
          onPointerDown={(e) => beginDrag('move', e)}
        >
          {CORNERS.map((corner) => (
            <span
              key={corner}
              className={`receipt-crop__handle receipt-crop__handle--${corner}`}
              data-testid={`${testId}-handle-${corner}`}
              onPointerDown={(e) => beginDrag(corner, e)}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export default ReceiptCropOverlay;
