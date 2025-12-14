import React from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { add, cloudDownloadOutline, globeOutline, heart, heartOutline } from 'ionicons/icons';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type SortOption = 'recent' | 'likes';

interface IconSetsToolbarProps {
  segment: 'my' | 'community';
  sortBy: SortOption;
  itemCount: number;
  selectedIconSet: IconSetListItem | null;
  onSortChange: (sort: SortOption) => void;
  onCreate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onPublish: () => void;
  onDownload: () => void;
  onRevoke: () => void;
  onLike: () => void;
}

const IconSetsToolbar: React.FC<IconSetsToolbarProps> = ({
  segment,
  sortBy,
  itemCount,
  selectedIconSet,
  onSortChange,
  onCreate,
  onEdit,
  onDelete,
  onPublish,
  onDownload,
  onRevoke,
  onLike,
}) => {
  const isPublished = selectedIconSet?.pub ?? false;
  const isRevoked = selectedIconSet?.revoked ?? false;
  const isLiked = selectedIconSet?.isLiked ?? false;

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
        {segment === 'community' && (
          <IonButton
            onClick={onLike}
            disabled={!selectedIconSet}
            title={isLiked ? 'Unlike Icon Set' : 'Like Icon Set'}
            aria-label={isLiked ? 'Unlike Icon Set' : 'Like Icon Set'}
            color={isLiked ? 'danger' : undefined}
          >
            <IonIcon slot="icon-only" icon={isLiked ? heart : heartOutline} />
          </IonButton>
        )}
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
            {!isPublished && !isRevoked && (
              <IonButton
                onClick={onPublish}
                disabled={!selectedIconSet}
                title="Publish Icon Set"
                aria-label="Publish Icon Set"
              >
                <IonIcon
                  className="lucide-icon"
                  slot="icon-only"
                  icon={globeOutline}
                />
              </IonButton>
            )}
            {!isRevoked && !isPublished && (
              <IonButton
                onClick={onRevoke}
                disabled={!selectedIconSet}
                title="Archive Icon Set"
                aria-label="Archive Icon Set"
              >
                <IonIcon className="lucide-icon" slot="icon-only" src="/assets/icons/user-lock.svg" />
              </IonButton>
            )}
          </>
        )}
      </IonButtons>
    </IonToolbar>
  );
};

export default IconSetsToolbar;
