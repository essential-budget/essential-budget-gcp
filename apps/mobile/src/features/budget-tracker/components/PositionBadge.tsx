import React from 'react';
import { IonBadge } from '@ionic/react';

interface PositionBadgeProps {
  position: string | number;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Reusable component for displaying position badges on item names.
 * Used in PlannerGrid, HistoryGrid, and chart legends.
 */
const PositionBadge: React.FC<PositionBadgeProps> = ({
  position,
  className = 'planner-badge',
  style,
}) => {
  return (
    <IonBadge
      className={className}
      style={{
        fontSize: '0.75em',
        padding: '2px 6px',
        ...style,
      }}
    >
      {position}
    </IonBadge>
  );
};

export default PositionBadge;
