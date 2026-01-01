import React from 'react';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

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
      <Icon
        ionIcon={checkmarkOutline}
        size="1.25rem"
        color="var(--ion-text-color)"
      />
    </div>
  );
};

export default RevokedCellRenderer;
