import React from 'react';
import { IonBadge } from '@ionic/react';

interface ScalableBadgeProps {
  children: React.ReactNode;
  className?: string;
  color?: string;
  style?: React.CSSProperties;
  slot?: string;
}

/**
 * A badge component with consistent sizing that scales with font size settings.
 * Uses 0.6875rem (11px at 100%) for consistent badge text across the app.
 */
const ScalableBadge: React.FC<ScalableBadgeProps> = ({
  children,
  className,
  color,
  style,
  slot,
}) => {
  return (
    <IonBadge
      className={className}
      color={color}
      slot={slot}
      style={{
        fontSize: '0.6875rem',
        minWidth: '1.125rem',
        height: '1.125rem',
        padding: '0.125rem 0.25rem',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        ...style,
      }}
    >
      {children}
    </IonBadge>
  );
};

export default ScalableBadge;
