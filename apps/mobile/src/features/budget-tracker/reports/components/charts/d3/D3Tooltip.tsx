import React, { CSSProperties, useRef, useEffect, useState } from 'react';
import {
  placeTooltip,
  type TooltipPlacement,
  type TooltipPoint,
} from './tooltipPlacement';

export type TooltipPosition = TooltipPoint;

export interface D3TooltipProps {
  visible: boolean;
  position: TooltipPosition;
  children: React.ReactNode;
  containerWidth: number;
  containerHeight: number;
}

/**
 * Size assumed before the tooltip has been measured. It only decides where
 * the first, invisible frame renders so the real size can be read off it.
 */
const ESTIMATED_SIZE = { width: 220, height: 100 };

/**
 * Reusable tooltip component for D3 charts.
 *
 * Positions itself beside the pointer and stays inside the chart container;
 * the whole placement policy (right, left, above, below, clamped) is
 * `placeTooltip`, which is a pure function so the order is tested without a
 * DOM. The rendered div carries `data-side` with the placement it took.
 */
const D3Tooltip: React.FC<D3TooltipProps> = ({
  visible,
  position,
  children,
  containerWidth,
  containerHeight,
}) => {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [isMeasured, setIsMeasured] = useState(false);

  const estimatePlacement = (): TooltipPlacement =>
    placeTooltip({
      anchor: position,
      tooltip: ESTIMATED_SIZE,
      container: { width: containerWidth, height: containerHeight },
    });

  const [placement, setPlacement] =
    useState<TooltipPlacement>(estimatePlacement);

  // Re-estimate when the anchor or container changes and measure again.
  useEffect(() => {
    setIsMeasured(false);
    setPlacement(estimatePlacement());
  }, [position.x, position.y, containerWidth, containerHeight]);

  useEffect(() => {
    if (!visible || !tooltipRef.current) return;

    const rect = tooltipRef.current.getBoundingClientRect();
    setPlacement(
      placeTooltip({
        anchor: position,
        tooltip: {
          width: rect.width || ESTIMATED_SIZE.width,
          height: rect.height || ESTIMATED_SIZE.height,
        },
        container: { width: containerWidth, height: containerHeight },
      }),
    );
    setIsMeasured(true);
  }, [visible, position, containerWidth, containerHeight]);

  if (!visible) return null;

  const tooltipStyle: CSSProperties = {
    position: 'absolute',
    left: `${placement.left}px`,
    top: `${placement.top}px`,
    backgroundColor: 'var(--ion-background-color)',
    padding: '12px',
    border: '1px solid var(--ion-color-light)',
    borderRadius: '4px',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
    pointerEvents: 'none',
    zIndex: 1000,
    maxWidth: '280px',
    minWidth: '150px',
    fontSize: '14px',
    // Hide tooltip until it's been measured and positioned correctly
    opacity: isMeasured ? 1 : 0,
    transition: 'opacity 0.1s ease-in-out',
  };

  return (
    <div ref={tooltipRef} style={tooltipStyle} data-side={placement.side}>
      {children}
    </div>
  );
};

export default D3Tooltip;
