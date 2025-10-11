import React from 'react';
import { IonIcon, IonBadge } from '@ionic/react';
import { peopleOutline, lockClosedOutline } from 'ionicons/icons';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';

interface ShareIconCellRendererProps {
  data: Budget;
  currentUserId?: string;
  node?: {
    isSelected: () => boolean;
  };
}

const ShareIconCellRenderer: React.FC<ShareIconCellRendererProps> = ({
  data,
  currentUserId,
  node,
}) => {
  const shareCount = data.shrCnt || 0;
  const permission = data.perm;

  // Show icon if budget has a permission level set
  if (!permission) return null;

  // Check if row is selected
  const isSelected = node?.isSelected();

  // Private budget (owner who hasn't shared)
  const isPrivate = permission === 'owner' && shareCount === 0;

  // Map permission to display label
  const permissionLabels = {
    owner: 'Owner',
    edit: 'Editor',
    view: 'Viewer',
  };
  const displayLabel = isPrivate ? 'Private' : permissionLabels[permission];
  const displayIcon = isPrivate ? lockClosedOutline : peopleOutline;

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        height: '100%',
        gap: '8px',
        paddingLeft: '8px',
      }}
    >
      <div
        style={{
          position: 'relative',
          right: '4px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <IonIcon
          icon={displayIcon}
          style={{ fontSize: '20px', opacity: 0.7 }}
        />
        {shareCount > 0 && (
          <IonBadge
            style={{
              position: 'absolute',
              top: '-10px',
              right: '-8px',
              fontSize: '10px',
              minWidth: '16px',
              height: '16px',
              padding: '0 4px',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
            }}
          >
            {shareCount}
          </IonBadge>
        )}
      </div>
      <span
        style={{
          fontSize: '14px',
          color: 'inherit',
          opacity: isSelected ? 1 : 0.8,
        }}
      >
        {displayLabel}
      </span>
    </div>
  );
};

export default ShareIconCellRenderer;
