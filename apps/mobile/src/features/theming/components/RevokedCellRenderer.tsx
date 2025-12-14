import React from 'react';
import { IonIcon } from '@ionic/react';
import { checkmark } from 'ionicons/icons';

interface RevokedCellRendererProps {
  data: { revoked?: boolean };
}

const RevokedCellRenderer: React.FC<RevokedCellRendererProps> = ({ data }) => {
  if (!data?.revoked) return null;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
      }}
    >
      <IonIcon
        icon={checkmark}
        style={{ fontSize: '1.25rem', color: 'var(--ion-text-color)' }}
      />
    </div>
  );
};

export default RevokedCellRenderer;
