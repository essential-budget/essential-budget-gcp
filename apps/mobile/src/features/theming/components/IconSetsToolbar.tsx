import React, { useMemo, useState } from 'react';
import {
  addOutline,
  closeOutline,
  cloudDownloadOutline,
  globeOutline,
  heart,
  heartOutline,
  openOutline,
  settingsOutline,
  bookmark,
  bookmarkOutline,
} from 'ionicons/icons';
import { IonContent, IonModal } from '@ionic/react';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { SubscriptionView } from '@/core/features/subscription';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunitySortSelect, {
  CommunitySortOption,
} from './CommunitySortSelect';

type SortOption = CommunitySortOption;

interface IconSetsToolbarProps {
  segment: 'my' | 'community';
  sortBy: SortOption;
  selectedIconSet: IconSetListItem | null;
  isPremium: boolean;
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
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const IconSetsToolbar: React.FC<IconSetsToolbarProps> = ({
  segment,
  sortBy,
  selectedIconSet,
  isPremium,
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
  rowCount = 0,
}) => {
  const [showSubscriptionPaywall, setShowSubscriptionPaywall] = useState(false);
  const isPublished = selectedIconSet?.pub ?? false;
  const isRevoked = selectedIconSet?.revoked ?? false;
  const isLiked = selectedIconSet?.isLiked ?? false;
  const isBookmarked = selectedIconSet?.isBookmarked ?? false;

  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [];

    // Community-specific: Filter (sort) button
    if (segment === 'community') {
      items.push({
        id: 'filter',
        label: 'Filter',
        render: () => (
          <CommunitySortSelect value={sortBy} onChange={onSortChange} />
        ),
      });
    }

    items.push({
      id: 'download',
      icon: cloudDownloadOutline,
      label: 'Download Icon Set',
      onClick: onDownload,
      disabled: !selectedIconSet,
    });

    // Grid settings always last on left side
    items.push({
      id: 'grid-settings',
      icon: settingsOutline,
      label: 'Grid Settings',
      onClick: () => onOpenGridSettings?.(),
      disabled: rowCount === 0,
    });

    return items;
  }, [
    segment,
    onOpenGridSettings,
    onDownload,
    selectedIconSet,
    rowCount,
    sortBy,
    onSortChange,
  ]);

  const rightItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'open',
        icon: openOutline,
        label: 'Open Icon Set',
        onClick: () => onOpen?.(),
        disabled: !selectedIconSet,
      },
    ];

    if (segment === 'community') {
      items.push({
        id: 'like',
        icon: isLiked ? heart : heartOutline,
        label: isLiked ? 'Unlike' : 'Like',
        onClick: () => onToggleLike?.(),
        disabled: !selectedIconSet,
      });
      items.push({
        id: 'bookmark',
        icon: isBookmarked ? bookmark : bookmarkOutline,
        label: isBookmarked ? 'Remove Bookmark' : 'Add Bookmark',
        onClick: () => onToggleBookmark?.(),
        disabled: !selectedIconSet,
      });
    }

    if (segment === 'my') {
      items.push({
        id: 'create',
        icon: addOutline,
        label: isPremium ? 'New Icon Set' : 'New Icon Set (Premium)',
        onClick: isPremium ? onCreate : () => setShowSubscriptionPaywall(true),
      });
      items.push({
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: isRevoked ? 'Cannot edit revoked icon set' : 'Edit Icon Set',
        onClick: onEdit,
        disabled: !selectedIconSet || isRevoked,
      });
      items.push({
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: isRevoked ? 'Cannot delete revoked icon set' : 'Delete Icon Set',
        onClick: onDelete,
        disabled: !selectedIconSet || isRevoked,
      });
      items.push({
        id: 'publish',
        icon: globeOutline,
        label: isPublished ? 'Already published' : 'Publish Icon Set',
        onClick: onPublish,
        disabled: !selectedIconSet || isPublished,
      });
      items.push({
        id: 'revoke',
        icon: '/assets/icons/user-lock.svg',
        label: isRevoked
          ? 'Already revoked'
          : isPublished
            ? 'Cannot revoke published icon set'
            : 'Revoke Icon Set',
        onClick: onRevoke,
        disabled: !selectedIconSet || isRevoked || isPublished,
      });
    }

    return items;
  }, [
    segment,
    selectedIconSet,
    isPublished,
    isRevoked,
    isLiked,
    isBookmarked,
    isPremium,
    onOpen,
    onCreate,
    onEdit,
    onDelete,
    onPublish,
    onRevoke,
    onToggleLike,
    onToggleBookmark,
  ]);

  return (
    <>
      <EBToolbar leftItems={leftItems} rightItems={rightItems} />

      <IonModal
        isOpen={showSubscriptionPaywall}
        onDidDismiss={() => setShowSubscriptionPaywall(false)}
      >
        <EBToolbar
          title="Premium Feature"
          rightItems={[
            {
              id: 'close',
              icon: closeOutline,
              label: 'Close',
              onClick: () => setShowSubscriptionPaywall(false),
            },
          ]}
        />
        <IonContent>
          <SubscriptionView onClose={() => setShowSubscriptionPaywall(false)} />
        </IonContent>
      </IonModal>
    </>
  );
};

export default IconSetsToolbar;
