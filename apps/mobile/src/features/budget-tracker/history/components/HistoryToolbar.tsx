import React, { forwardRef, useImperativeHandle, useMemo } from 'react';
import { eyeOutline, settingsOutline, arrowUndoOutline, filterOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
  onUndoItem?: (item: HistoryItem) => void;
  canUndo?: boolean;
  onOpenGridSettings?: () => void;
  onOpenFilterModal?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

export interface HistoryToolbarRef {
  handleView: () => void;
}

const HistoryToolbar = forwardRef<HistoryToolbarRef, HistoryToolbarProps>(
  ({ selectedHistoryItem, onViewItem, onUndoItem, canUndo = false, onOpenGridSettings, onOpenFilterModal, rowCount = 0 }, ref) => {
    const handleView = () => {
      if (selectedHistoryItem && onViewItem) {
        onViewItem(selectedHistoryItem);
      }
    };

    useImperativeHandle(ref, () => ({
      handleView,
    }));

    const leftItems = useMemo((): EBToolbarItem[] => [
      {
        id: 'filter',
        icon: filterOutline,
        label: 'Filter by Status',
        onClick: () => onOpenFilterModal?.(),
      },
      {
        id: 'view',
        icon: eyeOutline,
        label: 'View History Item',
        onClick: handleView,
        disabled: !selectedHistoryItem,
      },
      {
        id: 'grid-settings',
        icon: settingsOutline,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        disabled: rowCount === 0,
      },
    ], [selectedHistoryItem, onOpenGridSettings, onOpenFilterModal, rowCount]);

    const rightItems = useMemo((): EBToolbarItem[] => [
      {
        id: 'undo',
        icon: arrowUndoOutline,
        label: 'Undo Action',
        onClick: () => onUndoItem && selectedHistoryItem && onUndoItem(selectedHistoryItem),
        disabled: !selectedHistoryItem || !canUndo,
      },
    ], [selectedHistoryItem, canUndo, onUndoItem]);

    return <EBToolbar leftItems={leftItems} rightItems={rightItems} />;
  },
);

HistoryToolbar.displayName = 'HistoryToolbar';

export default HistoryToolbar;
