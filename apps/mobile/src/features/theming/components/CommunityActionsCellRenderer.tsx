/**
 * CommunityActionsCellRenderer - Combined like, bookmark, and navigate buttons for community grids
 */
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import {
  heart,
  heartOutline,
  bookmark,
  bookmarkOutline,
  arrowForwardOutline,
} from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';

export interface CommunityActionsCellRendererProps extends ICellRendererParams {
  onToggleLike?: (data: unknown) => void;
  onToggleBookmark?: (data: unknown) => void;
  onNavigate?: (data: unknown) => void;
  showLike?: boolean;
  showNavigate?: boolean;
}

const CommunityActionsCellRenderer: React.FC<
  CommunityActionsCellRendererProps
> = (props) => {
  const {
    data,
    onToggleLike,
    onToggleBookmark,
    onNavigate,
    showLike = true,
    showNavigate = true,
  } = props;

  if (!data || data.header) return null;

  const isLiked = data.isLiked ?? false;
  const isBookmarked = data.isBookmarked ?? false;

  const handleLikeClick = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    onToggleLike?.(data);
  };

  const handleBookmarkClick = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    onToggleBookmark?.(data);
  };

  const handleNavigateClick = (e?: React.MouseEvent) => {
    e?.stopPropagation();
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
        <IconButton
          className="grid-cell-button"
          onClick={handleLikeClick}
          ariaLabel={isLiked ? 'Unlike' : 'Like'}
          ionIcon={isLiked ? heart : heartOutline}
          iconStyle={{ fontSize: '1.2rem' }}
          style={{
            color: isLiked
              ? 'var(--ion-color-danger)'
              : 'var(--ion-color-medium)',
          }}
        />
      )}
      <IconButton
        className="grid-cell-button"
        onClick={handleBookmarkClick}
        ariaLabel={isBookmarked ? 'Remove bookmark' : 'Bookmark'}
        ionIcon={isBookmarked ? bookmark : bookmarkOutline}
        iconStyle={{ fontSize: '1.2rem' }}
        style={{
          color: isBookmarked
            ? 'var(--ion-color-primary)'
            : 'var(--ion-color-medium)',
        }}
      />
      {showNavigate && (
        <IconButton
          className="grid-cell-button"
          onClick={handleNavigateClick}
          ariaLabel="View details"
          ionIcon={arrowForwardOutline}
          iconStyle={{ fontSize: '1.2rem' }}
          style={{ color: 'var(--ion-color-primary)' }}
        />
      )}
    </div>
  );
};

export default CommunityActionsCellRenderer;
