import React from 'react';
import { IonIcon } from '@ionic/react';
import { checkmark } from 'ionicons/icons';

interface AICellRendererProps {
  data: { ai?: boolean };
}

const AICellRenderer: React.FC<AICellRendererProps> = ({ data }) => {
  if (!data?.ai) return null;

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

export default AICellRenderer;
