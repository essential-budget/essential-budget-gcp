import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, cloudDownloadOutline, globeOutline, star, starOutline } from 'ionicons/icons';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type SortOption = 'recent' | 'likes';

interface IconSetsToolbarProps {
  segment: 'my' | 'community';
  sortBy: SortOption;
  itemCount: number;
  selectedIconSet: IconSetListItem | null;
  showBookmarkedOnly: boolean;
  onSortChange: (sort: SortOption) => void;
  onCreate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onPublish: () => void;
  onDownload: () => void;
  onRevoke: () => void;
  /** Toggle bookmark filter (show only bookmarked items) */
  onToggleBookmarkFilter?: () => void;
}

const IconSetsToolbar: React.FC<IconSetsToolbarProps> = ({
  segment,
  sortBy,
  itemCount,
  selectedIconSet,
  showBookmarkedOnly,
  onSortChange,
  onCreate,
  onEdit,
  onDelete,
  onPublish,
  onDownload,
  onRevoke,
  onToggleBookmarkFilter,
}) => {
  const isPublished = selectedIconSet?.pub ?? false;
  const isRevoked = selectedIconSet?.revoked ?? false;

  return (
    <IonToolbar>
      {segment === 'my' && (
        <IonButtons slot="start">
          <IonButton
            onClick={onDownload}
            disabled={!selectedIconSet}
            title="Download Icon Set"
            aria-label="Download Icon Set"
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
        </IonButtons>
      )}
      {segment === 'community' && (
        <IonButtons slot="start">
          {onToggleBookmarkFilter && (
            <IonButton
              onClick={onToggleBookmarkFilter}
              color={showBookmarkedOnly ? 'warning' : undefined}
              title={showBookmarkedOnly ? 'Show All' : 'Show Bookmarked Only'}
            >
              <IonIcon slot="icon-only" icon={showBookmarkedOnly ? star : starOutline} />
            </IonButton>
          )}
          <IonSelect
            value={sortBy}
            onIonChange={(e) => onSortChange(e.detail.value)}
            interface="popover"
            className="sort-select"
            disabled={itemCount === 0}
          >
            <IonSelectOption value="recent">Most Recent</IonSelectOption>
            <IonSelectOption value="likes">Most Liked</IonSelectOption>
          </IonSelect>
        </IonButtons>
      )}
      <IonButtons slot="end">
        {segment === 'my' && (
          <>
            <IonButton onClick={onCreate} title="New Icon Set">
              <IonIcon slot="icon-only" icon={add} />
            </IonButton>
            <IonButton
              onClick={onEdit}
              disabled={!selectedIconSet || isRevoked}
              title={isRevoked ? 'Cannot edit revoked icon set' : 'Edit Icon Set'}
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
              title={isRevoked ? 'Cannot delete revoked icon set' : 'Delete Icon Set'}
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
              disabled={!selectedIconSet || isPublished || isRevoked}
              title={isRevoked ? 'Cannot publish revoked icon set' : isPublished ? 'Already published' : 'Publish Icon Set'}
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
              title={isRevoked ? 'Already revoked' : isPublished ? 'Cannot revoke published icon set' : 'Revoke Icon Set'}
              aria-label="Revoke Icon Set"
            >
              <IonIcon className="lucide-icon" slot="icon-only" src="/assets/icons/user-lock.svg" />
            </IonButton>
          </>
        )}
      </IonButtons>
    </IonToolbar>
  );
};

export default IconSetsToolbar;
