/**
 * ProfileActionsCellRenderer - Combined like and navigate buttons for profile grids
 */
import React from 'react';
import { ICellRendererParams } from 'ag-grid-community';
import { heart, heartOutline, arrowForwardOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';

export interface ProfileActionsCellRendererProps extends ICellRendererParams {
  onToggleLike?: (data: unknown) => void;
  onNavigate?: (data: unknown) => void;
  isLikedField?: string;
  showNavigate?: boolean;
}

const ProfileActionsCellRenderer: React.FC<ProfileActionsCellRendererProps> = (
  props,
) => {
  const {
    data,
    onToggleLike,
    onNavigate,
    isLikedField = 'isLiked',
    showNavigate = true,
  } = props;

  if (!data || data.header) return null;

  const isLiked = data[isLikedField] ?? false;

  const handleLikeClick = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    onToggleLike?.(data);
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
      <IconButton
        className="grid-cell-button"
        onClick={handleLikeClick}
        ariaLabel={isLiked ? 'Unlike' : 'Like'}
        ionIcon={isLiked ? heart : heartOutline}
        iconStyle={{ fontSize: '1.2rem' }}
        style={{ color: 'var(--ion-color-primary)' }}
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

export default ProfileActionsCellRenderer;
