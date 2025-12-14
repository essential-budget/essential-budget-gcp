/**
 * ProfileActionsCellRenderer - Combined like and navigate buttons for profile grids
 */
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonButton, IonIcon } from '@ionic/react';
import { heart, heartOutline, arrowForward } from 'ionicons/icons';

export interface ProfileActionsCellRendererProps extends ICellRendererParams {
  onToggleLike?: (data: unknown) => void;
  onNavigate?: (data: unknown) => void;
  isLikedField?: string;
  showNavigate?: boolean;
}

const ProfileActionsCellRenderer: React.FC<ProfileActionsCellRendererProps> = (props) => {
  const { data, onToggleLike, onNavigate, isLikedField = 'isLiked', showNavigate = true } = props;

  if (!data || data.header) return null;

  const isLiked = data[isLikedField] ?? false;

  const handleLikeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleLike?.(data);
  };

  const handleNavigateClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onNavigate?.(data);
  };

  const containerStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    width: '100%',
    height: '100%',
    gap: '0',
  };

  return (
    <div style={containerStyle}>
      <IonButton
        className="grid-cell-button"
        onClick={handleLikeClick}
        aria-label={isLiked ? 'Unlike' : 'Like'}
        fill="clear"
        color="primary"
        size="small"
      >
        <IonIcon
          slot="icon-only"
          icon={isLiked ? heart : heartOutline}
          style={{ fontSize: '1.2rem' }}
        />
      </IonButton>
      {showNavigate && (
        <IonButton
          className="grid-cell-button"
          onClick={handleNavigateClick}
          aria-label="View details"
          fill="clear"
          color="primary"
          size="small"
        >
          <IonIcon
            slot="icon-only"
            icon={arrowForward}
            style={{ fontSize: '1.2rem' }}
          />
        </IonButton>
      )}
    </div>
  );
};

export default ProfileActionsCellRenderer;
