/**
 * EBToggle - Accessibility-aware toggle that scales with font size
 *
 * Wraps IonToggle with proper sizing that scales proportionally
 * with the user's accessibility font size setting.
 */

import React from 'react';
import { IonToggle } from '@ionic/react';
import type { ComponentProps } from 'react';
import './EBToggle.scss';

type IonToggleProps = ComponentProps<typeof IonToggle>;

export interface EBToggleProps extends IonToggleProps {
  /** Additional inline styles */
  style?: React.CSSProperties;
}

/**
 * Toggle component that scales with accessibility font size.
 * Use this instead of IonToggle throughout the app.
 */
const EBToggle: React.FC<EBToggleProps> = ({ style, className, ...props }) => {
  return (
    <IonToggle
      {...props}
      className={`eb-toggle ${className || ''}`}
      style={style}
    />
  );
};

export default EBToggle;
