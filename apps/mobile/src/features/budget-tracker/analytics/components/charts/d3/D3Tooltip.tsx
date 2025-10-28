import React, { CSSProperties } from 'react';

export interface TooltipPosition {
  x: number;
  y: number;
}

export interface D3TooltipProps {
  visible: boolean;
  position: TooltipPosition;
  children: React.ReactNode;
  containerWidth: number;
  containerHeight: number;
}

/**
 * Reusable tooltip component for D3 charts
 * Automatically positions itself to stay within container bounds
 */
const D3Tooltip: React.FC<D3TooltipProps> = ({
  visible,
  position,
  children,
  containerWidth,
  containerHeight,
}) => {
  if (!visible) return null;

  // Offset from cursor (closer to cursor for better UX)
  const offset = { x: 15, y: -30 };

  // Calculate initial position
  let left = position.x + offset.x;
  let top = position.y + offset.y;

  // Estimate tooltip size (smaller estimate to avoid aggressive repositioning)
  const estimatedWidth = 200;
  const estimatedHeight = 80;

  // Adjust horizontal position if tooltip would overflow right edge
  if (left + estimatedWidth > containerWidth) {
    left = position.x - estimatedWidth - offset.x;
  }

  // Adjust vertical position if tooltip would overflow bottom edge
  if (top + estimatedHeight > containerHeight) {
    top = position.y - estimatedHeight - offset.y;
  }

  // Ensure tooltip doesn't go off left edge
  if (left < 0) {
    left = offset.x;
  }

  // Ensure tooltip doesn't go off top edge
  if (top < 0) {
    top = offset.y;
  }

  const tooltipStyle: CSSProperties = {
    position: 'absolute',
    left: `${left}px`,
    top: `${top}px`,
    backgroundColor: 'var(--ion-background-color)',
    padding: '12px',
    border: '1px solid var(--ion-color-light)',
    borderRadius: '4px',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
    pointerEvents: 'none',
    zIndex: 1000,
    maxWidth: '300px',
    fontSize: '14px',
  };

  return <div style={tooltipStyle}>{children}</div>;
};

export default D3Tooltip;
