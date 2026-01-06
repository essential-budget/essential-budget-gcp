import React from 'react';
import { IonBadge } from '@ionic/react';

interface PositionBadgeProps {
  /** Pre-formatted badge text (e.g., "#1", "#1 2w") - displayed as-is */
  text?: string;
  /** Position number - will be prefixed with "#" (for backward compatibility) */
  position?: string | number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Reusable component for displaying position badges on item names.
 * Used in PlannerGrid, PlannerCalendar, HistoryGrid, and chart legends.
 */
const PositionBadge: React.FC<PositionBadgeProps> = ({
  text,
  position,
  className = 'planner-badge',
  style,
}) => {
  // Use text if provided, otherwise format position with "#" prefix
  const displayText = text ?? (position !== undefined ? `#${position}` : '');

  if (!displayText) return null;

  return (
    <IonBadge
      className={className}
      style={{
        padding: '2px 6px',
        flexShrink: 0,
        ...style,
      }}
    >
      {displayText}
    </IonBadge>
  );
};

export default PositionBadge;
