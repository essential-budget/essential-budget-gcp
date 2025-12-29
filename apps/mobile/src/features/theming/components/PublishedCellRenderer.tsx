import React from 'react';
import { globeOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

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
      <Icon
        ionIcon={globeOutline}
        size="1.25rem"
        style={{ opacity: 0.8 }}
      />
    </div>
  );
};

export default PublishedCellRenderer;
