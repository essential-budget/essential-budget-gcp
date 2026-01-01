import React, { useMemo } from 'react';
import { IonSpinner } from '@ionic/react';
import {
  add,
  cloudDownloadOutline,
  eyeOutline,
  reorderFourSharp,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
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
}) => {
  // Build left toolbar items
  const leftItems = useMemo((): EBToolbarItem[] => {
    const items: EBToolbarItem[] = [
      {
        id: 'grid-settings',
        icon: reorderFourSharp,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        iconStyle: { transform: 'rotate(90deg)' },
        disabled: rowCount === 0,
      },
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

    return items;
  }, [
    onOpenGridSettings,
    onDownload,
    onEdit,
    selectedIcon,
    readOnly,
    rowCount,
  ]);

  // Build right toolbar items (only for non-read-only mode)
  const rightItems = useMemo((): EBToolbarItem[] => {
    if (readOnly) return [];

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
