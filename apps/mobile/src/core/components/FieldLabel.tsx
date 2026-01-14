import React from 'react';
import { IonText } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import InfoPopover from './InfoPopover';

interface FieldLabelProps {
  label: string;
  required?: boolean;
  info?: string | React.ReactNode;
  infoTriggerId?: string;
  stacked?: boolean;
  icon?: string; // Ionicon name to display after the label
}

const FieldLabel: React.FC<FieldLabelProps> = ({
  label,
  required = false,
  info,
  infoTriggerId,
  stacked = false,
  icon,
}) => {
  const baseStyles: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontFamily:
      'var(--eb-theme-font-heading, var(--ion-font-family, system-ui, sans-serif))',
    fontSize: 'calc(var(--eb-theme-font-heading-size, 1) * 0.9rem)',
    fontWeight: 'var(--eb-theme-font-heading-weight, 600)' as unknown as number,
    color: 'var(--ion-color-primary)',
  };

  const horizontalStyles = {
    whiteSpace: 'nowrap' as const,
    flexShrink: 0,
    minWidth: 'calc(130px * var(--user-font-scale-factor, 1))',
    marginRight: '12px',
    marginBottom: '4px',
    paddingTop: '8px',
  };

  const stackedStyles = {
    width: '100%',
    paddingTop: '4px',
  };

  return (
    <div
      style={{
        ...baseStyles,
        ...(stacked ? stackedStyles : horizontalStyles),
      }}
    >
      <span
        style={
          stacked
            ? { display: 'flex', alignItems: 'center', gap: '6px' }
            : {
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                // paddingLeft: '0.25em',
              }
        }
      >
        <span>
          {label}
          {required && (
            <>
              {' '}
              <IonText color="danger">*</IonText>
            </>
          )}
        </span>
        {icon && (
          <Icon ionIcon={icon} size="0.75rem" color="var(--ion-color-medium)" />
        )}
      </span>
      {info && (
        <InfoPopover content={info} triggerId={infoTriggerId} iconSize={25} />
      )}
    </div>
  );
};

export default FieldLabel;
