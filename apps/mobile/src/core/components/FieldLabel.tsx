import React from 'react';
import { IonText } from '@ionic/react';
import InfoPopover from './InfoPopover';

interface FieldLabelProps {
  label: string;
  required?: boolean;
  info?: string | React.ReactNode;
  infoTriggerId?: string;
  stacked?: boolean;
}

const FieldLabel: React.FC<FieldLabelProps> = ({
  label,
  required = false,
  info,
  infoTriggerId,
  stacked = false,
}) => {
  const baseStyles = {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '14px',
    color: 'var(--ion-color-step-600, #666666)',
  };

  const horizontalStyles = {
    whiteSpace: 'nowrap' as const,
    flexShrink: 0,
    minWidth: '130px',
    marginRight: '12px',
    marginBottom: info ? '-6px' : '4px',
    paddingTop: info ? '3px' : '11px',
  };

  const stackedStyles = {
    width: '100%',
  };

  return (
    <div
      style={{ ...baseStyles, ...(stacked ? stackedStyles : horizontalStyles) }}
    >
      <span style={stacked ? {} : { whiteSpace: 'nowrap' }}>
        {label}
        {required && (
          <>
            {' '}
            <IonText color="danger">*</IonText>
          </>
        )}
      </span>
      {info && (
        <InfoPopover content={info} triggerId={infoTriggerId} iconSize={25} />
      )}
    </div>
  );
};

export default FieldLabel;
