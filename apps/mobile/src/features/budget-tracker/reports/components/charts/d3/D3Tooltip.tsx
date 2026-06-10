import React, { CSSProperties, useRef, useEffect, useState } from 'react';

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
  const tooltipRef = useRef<HTMLDivElement>(null);
  const [isMeasured, setIsMeasured] = useState(false);

  // Calculate initial position estimate
  const getInitialPosition = () => {
    const offset = { x: 15, y: -30 };
    const estimatedWidth = 220;
    const estimatedHeight = 100;

    let left = position.x + offset.x;
    let top = position.y + offset.y;

    // Basic bounds checking with estimates
    if (left + estimatedWidth > containerWidth) {
      left = position.x - estimatedWidth - offset.x;
    }
    if (top < 0) {
      top = position.y + Math.abs(offset.y);
    }

    return {
      left: Math.max(10, Math.min(containerWidth - estimatedWidth - 10, left)),
      top: Math.max(10, Math.min(containerHeight - estimatedHeight - 10, top)),
    };
  };

  const [adjustedPosition, setAdjustedPosition] = useState(getInitialPosition);

  // Update initial position when props change and reset measured state
  useEffect(() => {
    setIsMeasured(false);
    setAdjustedPosition(getInitialPosition());
  }, [position.x, position.y, containerWidth, containerHeight]);

  useEffect(() => {
    if (!visible || !tooltipRef.current) return;

    // Get actual tooltip dimensions
    const rect = tooltipRef.current.getBoundingClientRect();
    const actualWidth = rect.width || 220;
    const actualHeight = rect.height || 100;

    // Offset from cursor (closer to cursor for better UX)
    const offset = { x: 15, y: -30 };

    // Calculate initial position
    let left = position.x + offset.x;
    let top = position.y + offset.y;

    // Smart positioning to keep tooltip fully visible
    // Try right side first
    if (left + actualWidth > containerWidth - 10) {
      // Try left side of cursor
      left = position.x - actualWidth - offset.x;

      // If still doesn't fit, position at the edge
      if (left < 10) {
        left = Math.min(10, containerWidth - actualWidth - 10);
      }
    }

    // Vertical positioning - prioritize showing full tooltip
    const spaceBelow = containerHeight - position.y - 10;
    const spaceAbove = position.y - 10;

    if (actualHeight <= spaceBelow) {
      // Fits below cursor - use initial position
      // top already set to position.y + offset.y
    } else if (actualHeight <= spaceAbove) {
      // Doesn't fit below but fits above - position above cursor
      top = position.y - actualHeight - Math.abs(offset.y);
    } else {
      // Doesn't fit either place - choose side with more space
      if (spaceAbove > spaceBelow) {
        // More space above - pin to top
        top = 10;
      } else {
        // More space below - position as low as possible while staying on screen
        top = Math.max(10, containerHeight - actualHeight - 10);
      }
    }

    // Final safety bounds - only ensure within container, don't push down if already positioned
    const margin = 10;
    left = Math.max(
      margin,
      Math.min(containerWidth - actualWidth - margin, left),
    );
    // Don't use Math.min here - it would undo our positioning logic above
    top = Math.max(margin, top);

    setAdjustedPosition({ left, top });
    setIsMeasured(true);
  }, [visible, position, containerWidth, containerHeight]);

  if (!visible) return null;

  const tooltipStyle: CSSProperties = {
    position: 'absolute',
    left: `${adjustedPosition.left}px`,
    top: `${adjustedPosition.top}px`,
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
    <div ref={tooltipRef} style={tooltipStyle}>
      {children}
    </div>
  );
};

export default D3Tooltip;
