/**
 * EBCheckbox - Accessibility-aware checkbox that scales with font size
 *
 * Wraps IonCheckbox with proper sizing that scales proportionally
 * with the user's accessibility font size setting.
 */

import React from 'react';
import { IonCheckbox } from '@ionic/react';
import type { ComponentProps } from 'react';

type IonCheckboxProps = ComponentProps<typeof IonCheckbox>;

export interface EBCheckboxProps extends IonCheckboxProps {
  /** Additional inline styles */
  style?: React.CSSProperties;
}

/**
 * Checkbox component that scales with accessibility font size.
 * Use this instead of IonCheckbox throughout the app.
 */
const EBCheckbox: React.FC<EBCheckboxProps> = ({ style, ...props }) => {
  return (
    <IonCheckbox
      {...props}
      style={
        {
          // 1.125rem = 18px at default 16px base (Ionic MD default), scales with font size
          '--size': '1.125rem',
          ...style,
        } as React.CSSProperties
      }
    />
  );
};

export default EBCheckbox;
