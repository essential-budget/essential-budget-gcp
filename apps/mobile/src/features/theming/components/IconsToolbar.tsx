import React, { useMemo } from 'react';
import { IonSpinner } from '@ionic/react';
import {
  add,
  cloudDownloadOutline,
  eyeOutline,
  settingsOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { LikeButton } from './LikeButton';
import type { IconRowData } from '../utils/icon-row-utils';

interface IconsToolbarProps {
  loading: boolean;
  selectedIcon: IconRowData | null;
  selectedCount: number;
  generatingBatch: boolean;
  /** If true, disable all modifying actions (icon set is public/revoked/not owned) */
  readOnly?: boolean;
  onAdd: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onGenerateSelected: () => void;
  onDownload: () => void;
  /** Open grid settings dialog */
  onOpenGridSettings?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
  /** Toggle like on the selected icon (only for community icon sets) */
  onToggleLike?: (icon: IconRowData) => void;
}

const IconsToolbar: React.FC<IconsToolbarProps> = ({
  loading,
  selectedIcon,
  selectedCount,
  generatingBatch,
  readOnly = false,
  onAdd,
  onEdit,
  onDelete,
  onGenerateSelected,
  onDownload,
  onOpenGridSettings,
  rowCount = 0,
  onToggleLike,
}) => {
  // Build left toolbar items
  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'download',
        icon: cloudDownloadOutline,
        label: 'Download Icon Set',
        onClick: onDownload,
      },
    ];

    // For read-only, add view button to left side
    if (readOnly) {
      items.push({
        id: 'view',
        icon: eyeOutline,
        label: 'View Icon',
        onClick: onEdit,
        disabled: !selectedIcon,
      });
    }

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
    onOpenGridSettings,
    onDownload,
    onEdit,
    selectedIcon,
    readOnly,
    rowCount,
  ]);

  // Build right toolbar items
  const rightItems = useMemo((): EBToolbarItem[] => {
    // For read-only mode, show only the like button (if available)
    if (readOnly) {
      if (selectedIcon && onToggleLike) {
        return [
          {
            id: 'like',
            label: selectedIcon.isLiked ? 'Unlike Icon' : 'Like Icon',
            render: () => (
              <LikeButton
                likeCount={selectedIcon.likeCnt ?? 0}
                isLiked={selectedIcon.isLiked ?? false}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleLike(selectedIcon);
                }}
              />
            ),
          },
        ];
      }
      return [];
    }

    return [
      {
        id: 'add',
        icon: add,
        label: 'Add Icon',
        onClick: onAdd,
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Icon',
        onClick: onEdit,
        disabled: !selectedIcon,
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Icon',
        onClick: onDelete,
        disabled: !selectedIcon,
      },
      {
        id: 'generate',
        icon: '/ai-wand.svg',
        label:
          selectedCount === 1
            ? 'Generate icon'
            : `Generate ${selectedCount} icons`,
        onClick: onGenerateSelected,
        disabled: selectedCount === 0 || generatingBatch,
      },
    ];
  }, [
    readOnly,
    onAdd,
    onEdit,
    onDelete,
    onGenerateSelected,
    selectedIcon,
    selectedCount,
    generatingBatch,
    onToggleLike,
  ]);

  return (
    <div className="icons-toolbar-container">
      {loading && (
        <div className="icons-toolbar-loading">
          <IonSpinner name="crescent" />
        </div>
      )}
      <EBToolbar leftItems={leftItems} rightItems={rightItems} />
    </div>
  );
};

export default IconsToolbar;
