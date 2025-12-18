/**
 * CommunityActionsCellRenderer - Combined like, bookmark, and navigate buttons for community grids
 */
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { IonButton, IonIcon } from '@ionic/react';
import { heart, heartOutline, star, starOutline, arrowForward } from 'ionicons/icons';

export interface CommunityActionsCellRendererProps extends ICellRendererParams {
  onToggleLike?: (data: unknown) => void;
  onToggleBookmark?: (data: unknown) => void;
  onNavigate?: (data: unknown) => void;
  showLike?: boolean;
  showNavigate?: boolean;
}

const CommunityActionsCellRenderer: React.FC<CommunityActionsCellRendererProps> = (props) => {
  const { data, onToggleLike, onToggleBookmark, onNavigate, showLike = true, showNavigate = true } = props;

  if (!data || data.header) return null;

  const isLiked = data.isLiked ?? false;
  const isBookmarked = data.isBookmarked ?? false;

  const handleLikeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleLike?.(data);
  };

  const handleBookmarkClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleBookmark?.(data);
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
      {showLike && (
        <IonButton
          className="grid-cell-button"
          onClick={handleLikeClick}
          aria-label={isLiked ? 'Unlike' : 'Like'}
          fill="clear"
          color={isLiked ? 'danger' : 'medium'}
          size="small"
        >
          <IonIcon
            slot="icon-only"
            icon={isLiked ? heart : heartOutline}
            style={{ fontSize: '1.2rem' }}
          />
        </IonButton>
      )}
      <IonButton
        className="grid-cell-button"
        onClick={handleBookmarkClick}
        aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark'}
        fill="clear"
        color={isBookmarked ? 'warning' : 'medium'}
        size="small"
      >
        <IonIcon
          slot="icon-only"
          icon={isBookmarked ? star : starOutline}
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

export default CommunityActionsCellRenderer;
