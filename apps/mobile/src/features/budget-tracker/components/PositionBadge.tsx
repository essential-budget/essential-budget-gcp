import React from 'react';
import { IonBadge } from '@ionic/react';
import { formatOccurrence } from '@/utils/itemNameUtils';

interface PositionBadgeProps {
  /** Pre-formatted badge text (e.g., "1st", "1st 2 weeks") - displayed as-is */
  text?: string;
  /** Occurrence number, shown as an ordinal ("1st") */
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
  // Use text if provided, otherwise the occurrence as an ordinal
  const displayText =
    text ?? (position !== undefined ? formatOccurrence(position) : '');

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
