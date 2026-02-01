import React, {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useState,
  useEffect,
} from 'react';
import {
  eyeOutline,
  settingsOutline,
  arrowUndoOutline,
  filterOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';
import { DataGridColumn } from '@/core/components/DataGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { columnStateService } from '@/core/services/ColumnStateService';
import { setToastHandler } from '@/utils/fileSaver';
import ExportMenu from '@/features/budget-tracker/planner/components/ExportMenu';

interface HistoryToolbarProps {
  selectedHistoryItem?: HistoryItem;
  onViewItem?: (item: HistoryItem) => void;
  onUndoItem?: (item: HistoryItem) => void;
  canUndo?: boolean;
  onOpenGridSettings?: () => void;
  onOpenFilterModal?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
  /** History items for export */
  historyItems?: HistoryItem[];
  /** All available columns for export */
  allColumns?: DataGridColumn[];
}

export interface HistoryToolbarRef {
  handleView: () => void;
}

const HistoryToolbar = forwardRef<HistoryToolbarRef, HistoryToolbarProps>(
  (
    {
      selectedHistoryItem,
      onViewItem,
      onUndoItem,
      canUndo = false,
      onOpenGridSettings,
      onOpenFilterModal,
      rowCount = 0,
      historyItems = [],
      allColumns = [],
    },
    ref,
  ) => {
    const { currency, budgetTrackerService } = useApp();
    const { dateFormat } = useDateFormatContext();
    const { present } = useAppToast();
    const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
    const [budgetName, setBudgetName] = useState('Budget');

    // Set up toast handler for file save notifications
    useEffect(() => {
      setToastHandler((message: string, color?: string) => {
        present({
          message,
          duration: 3000,
          color: color || 'success',
        });
      });
    }, [present]);

    // Subscribe to budget name for export filename
    useEffect(() => {
      const subscription = budgetTrackerService.selectedBudget$.subscribe(
        (budget) => {
          setBudgetName(budget?.nm || 'Budget');
        },
      );
      return () => subscription.unsubscribe();
    }, [budgetTrackerService]);

    const handleView = () => {
      if (selectedHistoryItem && onViewItem) {
        onViewItem(selectedHistoryItem);
      }
    };

    useImperativeHandle(ref, () => ({
      handleView,
    }));

    /**
     * Gets visible columns for export by filtering allColumns based on
     * the column visibility state from ColumnStateService.
     */
    const getVisibleColumnsForExport = async (): Promise<DataGridColumn[]> => {
      if (!allColumns || allColumns.length === 0) return [];

      const visibleIds =
        await columnStateService.getVisibleColumnIds('history');
      if (visibleIds.length === 0) {
        // No saved state - return all columns (default for new users)
        return allColumns;
      }

      // Build columns in saved order, only including visible ones
      const columnMap = new Map(allColumns.map((col) => [col.key, col]));
      const orderedVisibleColumns: DataGridColumn[] = [];
      for (const colId of visibleIds) {
        const column = columnMap.get(colId);
        if (column) {
          orderedVisibleColumns.push(column);
        }
      }

      return orderedVisibleColumns;
    };

    const handleExcelExport = async () => {
      try {
        if (!historyItems || historyItems.length === 0 || !allColumns) {
          throw new Error('No data available for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportHistoryToExcel(
          historyItems,
          budgetName,
          visibleColumns,
          currency,
          dateFormat,
        );
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
        });
      }
    };

    const handleCSVExport = async () => {
      try {
        if (!historyItems || historyItems.length === 0 || !allColumns) {
          throw new Error('No data available for export');
        }

        const visibleColumns = await getVisibleColumnsForExport();

        const { ExportService } = await import('@/services/ExportService');
        const exportService = ExportService.getInstance();
        await exportService.exportHistoryToCSV(
          historyItems,
          budgetName,
          visibleColumns,
          currency,
          dateFormat,
        );
      } catch (error: any) {
        present({
          message: `Export failed: ${error.message}`,
          duration: 3000,
          color: 'danger',
        });
      }
    };

    const leftItems = useMemo(
      (): EBToolbarItem[] => [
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
          id: 'download',
          icon: '/assets/icons/file-down.svg',
          label: 'Export to Excel or CSV',
          onClick: () => setDownloadMenuOpen(true),
          disabled: rowCount === 0,
        },
        {
          id: 'grid-settings',
          icon: settingsOutline,
          label: 'Grid Settings',
          onClick: () => onOpenGridSettings?.(),
          disabled: rowCount === 0,
        },
      ],
      [selectedHistoryItem, onOpenGridSettings, onOpenFilterModal, rowCount],
    );

    const rightItems = useMemo(
      (): EBToolbarItem[] => [
        {
          id: 'undo',
          icon: arrowUndoOutline,
          label: 'Undo Action',
          onClick: () =>
            onUndoItem &&
            selectedHistoryItem &&
            onUndoItem(selectedHistoryItem),
          disabled: !selectedHistoryItem || !canUndo,
        },
      ],
      [selectedHistoryItem, canUndo, onUndoItem],
    );

    return (
      <>
        <EBToolbar leftItems={leftItems} rightItems={rightItems} />
        <ExportMenu
          isOpen={downloadMenuOpen}
          onClose={() => setDownloadMenuOpen(false)}
          onExcelExport={handleExcelExport}
          onCSVExport={handleCSVExport}
        />
      </>
    );
  },
);

HistoryToolbar.displayName = 'HistoryToolbar';

export default HistoryToolbar;
