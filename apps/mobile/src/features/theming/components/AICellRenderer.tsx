import React from 'react';
import { checkmark } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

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
      <Icon
        ionIcon={checkmark}
        size="1.25rem"
        color="var(--ion-text-color)"
      />
    </div>
  );
};

export default AICellRenderer;
