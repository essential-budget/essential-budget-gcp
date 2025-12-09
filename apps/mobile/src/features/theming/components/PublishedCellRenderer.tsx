import React from 'react';
import { IonIcon } from '@ionic/react';
import { globeOutline } from 'ionicons/icons';

interface PublishedCellRendererProps {
  data: { pub?: boolean };
}

const PublishedCellRenderer: React.FC<PublishedCellRendererProps> = ({ data }) => {
  if (!data?.pub) return null;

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
        icon={globeOutline}
        style={{ fontSize: '1.25rem', opacity: 0.8 }}
      />
    </div>
  );
};

export default PublishedCellRenderer;
