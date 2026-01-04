/**
 * ThemesToolbar - Toolbar for the themes page
 *
 * Features:
 * - Add theme button (triggers method selector)
 * - Edit/Delete buttons for selected theme
 * - Sort selector for community themes
 */

import React, { useMemo } from 'react';
import {
  addOutline,
  cloudDownloadOutline,
  cloudUploadOutline,
  eyeOutline,
  globeOutline,
  heart,
  heartOutline,
  reorderFourOutline,
  star,
  starOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import CommunitySortSelect, {
  CommunitySortOption,
} from './CommunitySortSelect';
import './ThemesToolbar.scss';

type ThemeSegment = 'my' | 'community';
type SortOption = CommunitySortOption;

interface ThemesToolbarProps {
  segment: ThemeSegment;
  sortBy: SortOption;
  selectedTheme: ThemeListItem | null;
  onSortChange: (sort: SortOption) => void;
  onAddTheme: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onPublish?: () => void;
  onRevoke?: () => void;
  /** View theme (for community themes - read-only) */
  onView?: () => void;
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
  /** Toggle like on selected theme (community only) */
  onToggleLike?: () => void;
  /** Toggle bookmark on selected theme (community only) */
  onToggleBookmark?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const ThemesToolbar: React.FC<ThemesToolbarProps> = ({
  segment,
  sortBy,
  selectedTheme,
  onSortChange,
  onAddTheme,
  onEdit,
  onDelete,
  onBackup,
  onRestore,
  onPublish,
  onRevoke,
  onView,
  onOpenGridSettings,
  onToggleLike,
  onToggleBookmark,
  rowCount = 0,
}) => {
  const isPublished = selectedTheme?.pub ?? false;
  const isRevoked = selectedTheme?.revoked ?? false;
  const isLiked = selectedTheme?.isLiked ?? false;
  const isBookmarked = selectedTheme?.isBookmarked ?? false;

  // Build left toolbar items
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
      label: 'Download Theme',
      onClick: onBackup,
      disabled: !selectedTheme,
    });

    // Community-specific: View button
    if (segment === 'community' && onView) {
      items.push({
        id: 'view',
        icon: eyeOutline,
        label: 'View Theme',
        onClick: onView,
        disabled: !selectedTheme,
      });
    }

    // My Themes: Restore button
    if (segment === 'my') {
      items.push({
        id: 'restore',
        icon: cloudUploadOutline,
        label: 'Restore Theme',
        onClick: onRestore,
      });
    }

    return items;
  }, [
    segment,
    selectedTheme,
    onOpenGridSettings,
    onBackup,
    onView,
    onRestore,
    rowCount,
    sortBy,
    onSortChange,
  ]);

  // Build right toolbar items
  const rightItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [];

    // Community-specific: Like and Bookmark
    if (segment === 'community') {
      items.push({
        id: 'like',
        icon: isLiked ? heart : heartOutline,
        label: isLiked ? 'Unlike' : 'Like',
        onClick: () => onToggleLike?.(),
        disabled: !selectedTheme,
      });
      items.push({
        id: 'bookmark',
        icon: isBookmarked ? star : starOutline,
        label: isBookmarked ? 'Remove Bookmark' : 'Add Bookmark',
        onClick: () => onToggleBookmark?.(),
        disabled: !selectedTheme,
      });
    }

    // My Themes: Add, Edit, Delete, Publish, Revoke
    if (segment === 'my') {
      items.push({
        id: 'add',
        icon: addOutline,
        label: 'New Theme',
        onClick: onAddTheme,
      });
      items.push({
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: isRevoked ? 'Cannot edit revoked theme' : 'Edit Theme',
        onClick: onEdit,
        disabled: !selectedTheme || isRevoked,
      });
      items.push({
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: isRevoked ? 'Cannot delete revoked theme' : 'Delete Theme',
        onClick: onDelete,
        disabled: !selectedTheme || isRevoked,
      });
      if (onPublish) {
        items.push({
          id: 'publish',
          icon: globeOutline,
          label: isPublished ? 'Already published' : 'Publish Theme',
          onClick: onPublish,
          disabled: !selectedTheme || isPublished,
        });
      }
      if (onRevoke) {
        items.push({
          id: 'revoke',
          icon: '/assets/icons/user-lock.svg',
          label: isRevoked
            ? 'Already revoked'
            : isPublished
              ? 'Cannot revoke published theme'
              : 'Revoke Theme',
          onClick: onRevoke,
          disabled: !selectedTheme || isRevoked || isPublished,
        });
      }
    }

    return items;
  }, [
    segment,
    selectedTheme,
    isPublished,
    isRevoked,
    isLiked,
    isBookmarked,
    onAddTheme,
    onEdit,
    onDelete,
    onPublish,
    onRevoke,
    onToggleLike,
    onToggleBookmark,
  ]);

  return (
    <div className="themes-toolbar-container">
      <EBToolbar leftItems={leftItems} rightItems={rightItems} />
    </div>
  );
};

export default ThemesToolbar;
