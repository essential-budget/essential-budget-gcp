import React from 'react';
import { bookmark, bookmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

interface StarCellRendererProps {
  data: { id: string; isBookmarked?: boolean };
  onClick?: (data: { id: string; isBookmarked?: boolean }) => void;
}

const StarCellRenderer: React.FC<StarCellRendererProps> = ({
  data,
  onClick,
}) => {
  if (!data) return null;

  const isBookmarked = data.isBookmarked ?? false;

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
        ionIcon={isBookmarked ? bookmark : bookmarkOutline}
        size="1.25rem"
        color={
          isBookmarked ? 'var(--ion-color-primary)' : 'var(--ion-color-medium)'
        }
      />
    </div>
  );
};

export default StarCellRenderer;
