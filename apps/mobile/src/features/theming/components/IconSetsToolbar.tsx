import React, { useMemo } from 'react';
import {
  addOutline,
  cloudDownloadOutline,
  globeOutline,
  heart,
  heartOutline,
  openOutline,
  reorderFourOutline,
  star,
  starOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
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
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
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
  rowCount = 0,
}) => {
  const isPublished = selectedIconSet?.pub ?? false;
  const isRevoked = selectedIconSet?.revoked ?? false;
  const isLiked = selectedIconSet?.isLiked ?? false;
  const isBookmarked = selectedIconSet?.isBookmarked ?? false;

  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'grid-settings',
        icon: reorderFourOutline,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        iconStyle: { transform: 'rotate(90deg)' },
        disabled: rowCount === 0,
      },
    ];

    // Community-specific: Filter (sort) button - right after grid settings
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
        icon: isBookmarked ? star : starOutline,
        label: isBookmarked ? 'Remove Bookmark' : 'Add Bookmark',
        onClick: () => onToggleBookmark?.(),
        disabled: !selectedIconSet,
      });
    }

    if (segment === 'my') {
      items.push({
        id: 'create',
        icon: addOutline,
        label: 'New Icon Set',
        onClick: onCreate,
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
    onOpen,
    onCreate,
    onEdit,
    onDelete,
    onPublish,
    onRevoke,
    onToggleLike,
    onToggleBookmark,
  ]);

  return <EBToolbar leftItems={leftItems} rightItems={rightItems} />;
};

export default IconSetsToolbar;
