import React, { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import { eye, reorderFourSharp, arrowUndoOutline, filterOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
  onUndoItem?: (item: HistoryItem) => void;
  canUndo?: boolean;
  onOpenGridSettings?: () => void;
  filterPopover?: React.ReactNode;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

export interface HistoryToolbarRef {
  handleView: () => void;
}

const HistoryToolbar = forwardRef<HistoryToolbarRef, HistoryToolbarProps>(
  ({ selectedHistoryItem, onViewItem, onUndoItem, canUndo = false, onOpenGridSettings, filterPopover, rowCount = 0 }, ref) => {
    const filterButtonRef = useRef<HTMLButtonElement>(null);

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
        id: 'grid-settings',
        icon: reorderFourSharp,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        iconStyle: { transform: 'rotate(90deg)' },
        disabled: rowCount === 0,
      },
      {
        id: 'filter',
        icon: filterOutline,
        label: 'Filter by Status',
        onClick: () => filterButtonRef.current?.click(),
        disabled: rowCount === 0,
      },
      {
        id: 'view',
        icon: eye,
        label: 'View History Item',
        onClick: handleView,
        disabled: !selectedHistoryItem,
      },
    ], [selectedHistoryItem, onOpenGridSettings, rowCount]);

    const rightItems = useMemo((): EBToolbarItem[] => [
      {
        id: 'undo',
        icon: arrowUndoOutline,
        label: 'Undo Action',
        onClick: () => onUndoItem && selectedHistoryItem && onUndoItem(selectedHistoryItem),
        disabled: !selectedHistoryItem || !canUndo,
      },
    ], [selectedHistoryItem, canUndo, onUndoItem]);

    return (
      <>
        <EBToolbar leftItems={leftItems} rightItems={rightItems} />
        {/* Hidden trigger for filter popover */}
        <IconButton
          ref={filterButtonRef}
          id="history-status-filter"
          ionIcon={filterOutline}
          ariaLabel="Filter by Status"
          style={{ display: 'none' }}
        />
        {filterPopover}
      </>
    );
  },
);

HistoryToolbar.displayName = 'HistoryToolbar';

export default HistoryToolbar;
