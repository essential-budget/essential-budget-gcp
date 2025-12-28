import React, { useState, useEffect } from 'react';
import { IonToolbar, IonButtons, IonButton, IonIcon } from '@ionic/react';
import {
  add,
  cloudDownloadOutline,
  globeOutline,
  heart,
  heartOutline,
  openOutline,
  reorderFourSharp,
  star,
  starOutline,
} from 'ionicons/icons';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunitySortSelect, {
  CommunitySortOption,
} from './CommunitySortSelect';

type SortOption = CommunitySortOption;

interface IconSetsToolbarProps {
  segment: 'my' | 'community';
  sortBy: SortOption;
  selectedIconSet: IconSetListItem | null;
  onSortChange: (sort: SortOption) => void;
  onCreate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onPublish: () => void;
  onDownload: () => void;
  onRevoke: () => void;
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
  /** Open the selected icon set */
  onOpen?: () => void;
  /** Toggle like on selected icon set (community only) */
  onToggleLike?: () => void;
  /** Toggle bookmark on selected icon set (community only) */
  onToggleBookmark?: () => void;
}

const IconSetsToolbar: React.FC<IconSetsToolbarProps> = ({
  segment,
  sortBy,
  selectedIconSet,
  onSortChange,
  onCreate,
  onEdit,
  onDelete,
  onPublish,
  onDownload,
  onRevoke,
  onOpenGridSettings,
  onOpen,
  onToggleLike,
  onToggleBookmark,
}) => {
  const [isSmallPhone, setIsSmallPhone] = useState(
    typeof window !== 'undefined' && window.innerWidth < 480,
  );

  useEffect(() => {
    const handleResize = () => {
      setIsSmallPhone(window.innerWidth < 480);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isPublished = selectedIconSet?.pub ?? false;
  const isRevoked = selectedIconSet?.revoked ?? false;
  const isLiked = selectedIconSet?.isLiked ?? false;
  const isBookmarked = selectedIconSet?.isBookmarked ?? false;

  const startButtons = (
    <>
      <IonButton
        onClick={onOpenGridSettings}
        title="Grid Settings"
        aria-label="Grid Settings"
      >
        <IonIcon
          slot="icon-only"
          icon={reorderFourSharp}
          style={{ transform: 'rotate(90deg)' }}
        />
      </IonButton>
      <IonButton
        onClick={onDownload}
        disabled={!selectedIconSet}
        title="Download Icon Set"
        aria-label="Download Icon Set"
      >
        <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
      </IonButton>
      {segment === 'community' && (
        <CommunitySortSelect value={sortBy} onChange={onSortChange} />
      )}
    </>
  );

  const endButtons = (
    <>
      <IonButton
        onClick={onOpen}
        disabled={!selectedIconSet}
        title="Open Icon Set"
        aria-label="Open Icon Set"
      >
        <IonIcon slot="icon-only" icon={openOutline} />
      </IonButton>
      {segment === 'community' && (
        <>
          <IonButton
            onClick={onToggleLike}
            disabled={!selectedIconSet}
            color={isLiked ? 'danger' : undefined}
            title={isLiked ? 'Unlike' : 'Like'}
            aria-label={isLiked ? 'Unlike' : 'Like'}
          >
            <IonIcon slot="icon-only" icon={isLiked ? heart : heartOutline} />
          </IonButton>
          <IonButton
            onClick={onToggleBookmark}
            disabled={!selectedIconSet}
            color={isBookmarked ? 'warning' : undefined}
            title={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
            aria-label={isBookmarked ? 'Remove Bookmark' : 'Add Bookmark'}
          >
            <IonIcon
              slot="icon-only"
              icon={isBookmarked ? star : starOutline}
            />
          </IonButton>
        </>
      )}
      {segment === 'my' && (
        <>
          <IonButton onClick={onCreate} title="New Icon Set">
            <IonIcon slot="icon-only" icon={add} />
          </IonButton>
          <IonButton
            onClick={onEdit}
            disabled={!selectedIconSet || isRevoked}
            title={
              isRevoked ? 'Cannot edit revoked icon set' : 'Edit Icon Set'
            }
            aria-label="Edit Icon Set"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              src="/assets/icons/pencil.svg"
            />
          </IonButton>
          <IonButton
            onClick={onDelete}
            disabled={!selectedIconSet || isRevoked}
            title={
              isRevoked ? 'Cannot delete revoked icon set' : 'Delete Icon Set'
            }
            aria-label="Delete Icon Set"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              src="/assets/icons/trash.svg"
            />
          </IonButton>
          <IonButton
            onClick={onPublish}
            disabled={!selectedIconSet || isPublished}
            title={isPublished ? 'Already published' : 'Publish Icon Set'}
            aria-label="Publish Icon Set"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              icon={globeOutline}
            />
          </IonButton>
          <IonButton
            onClick={onRevoke}
            disabled={!selectedIconSet || isRevoked || isPublished}
            title={
              isRevoked
                ? 'Already revoked'
                : isPublished
                  ? 'Cannot revoke published icon set'
                  : 'Revoke Icon Set'
            }
            aria-label="Revoke Icon Set"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              src="/assets/icons/user-lock.svg"
            />
          </IonButton>
        </>
      )}
    </>
  );

  // Small phone: Two compact toolbar rows with centered icons (My Icon Sets only)
  if (isSmallPhone && segment === 'my') {
    return (
      <React.Fragment key="two-row">
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{startButtons}</IonButtons>
        </IonToolbar>
        <IonToolbar className="compact-toolbar-row">
          <IonButtons>{endButtons}</IonButtons>
        </IonToolbar>
      </React.Fragment>
    );
  }

  // Larger screens or community: Single toolbar
  return (
    <IonToolbar key="single-row">
      <IonButtons slot="start">{startButtons}</IonButtons>
      <IonButtons slot="end">{endButtons}</IonButtons>
    </IonToolbar>
  );
};

export default IconSetsToolbar;
