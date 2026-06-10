import React from 'react';
import { heart, heartOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

interface LikedCellRendererProps {
  data: { id: string; isLiked?: boolean };
  onClick?: (data: { id: string; isLiked?: boolean }) => void;
}

const LikedCellRenderer: React.FC<LikedCellRendererProps> = ({
  data,
  onClick,
}) => {
  if (!data) return null;

  const isLiked = data.isLiked ?? false;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent row selection
    if (onClick) {
      onClick(data);
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100%',
        cursor: onClick ? 'pointer' : 'default',
      }}
      onClick={handleClick}
    >
      <Icon
        ionIcon={isLiked ? heart : heartOutline}
        size="1.25rem"
        color={isLiked ? 'var(--ion-color-danger)' : 'var(--ion-color-medium)'}
      />
    </div>
  );
};

export default LikedCellRenderer;
