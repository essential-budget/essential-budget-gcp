import React from 'react';
import { IonIcon } from '@ionic/react';
import { star, starOutline } from 'ionicons/icons';

interface StarCellRendererProps {
  data: { id: string; isBookmarked?: boolean };
  onClick?: (data: { id: string; isBookmarked?: boolean }) => void;
}

const StarCellRenderer: React.FC<StarCellRendererProps> = ({ data, onClick }) => {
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
      <IonIcon
        icon={isBookmarked ? star : starOutline}
        style={{
          fontSize: '1.25rem',
          color: isBookmarked ? 'var(--ion-color-warning)' : 'var(--ion-color-medium)',
        }}
      />
    </div>
  );
};

export default StarCellRenderer;
