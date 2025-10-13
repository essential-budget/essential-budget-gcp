import React from 'react';
import { IonText } from '@ionic/react';
import InfoPopover from './InfoPopover';

interface FieldLabelProps {
  label: string;
  required?: boolean;
  info?: string | React.ReactNode;
  infoTriggerId?: string;
}

const FieldLabel: React.FC<FieldLabelProps> = ({
  label,
  required = false,
  info,
  infoTriggerId,
}) => {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        whiteSpace: 'nowrap',
        flexShrink: 0,
        minWidth: '130px',
        marginRight: '12px',
        marginBottom: info ? '-6px' : '4px', // Less margin when info icon is present
        paddingTop: info ? '3px' : '11px', // Less padding when info icon is present
        fontSize: '14px',
        color: 'var(--ion-color-step-600, #666666)',
      }}
    >
      <span style={{ whiteSpace: 'nowrap' }}>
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
