import React, { useMemo, useCallback, useRef, useEffect } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils, DateFormatType } from '@my-eb-app/shared';
import { GridReadyEvent, GridApi, BodyScrollEndEvent } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';
import './HistoryGrid.scss';

export const getHistoryColumns = (
  currency: string,
  dateFormat: DateFormatType,
  _onShowItemInfo?: (historyItem: HistoryItem) => void,
): DataGridColumn[] => [
  {
    key: 'icn',
    field: 'icn',
    headerName: '',
    width: 50,
    cellRenderer: 'HistoryIconCellRenderer',
  },
  {
    key: 'sts',
    field: 'sts',
    headerName: 'Action',
    width: 100,
    valueFormatter: (params: { value: string | null | undefined }) => {
      const status = params.value;
      if (!status) return 'Unknown';
      if (status === 'R') return 'Resolved';
      if (status === 'D') return 'Deleted';
      // Log unexpected status values for debugging
      console.warn('Unexpected history status:', status);
      return 'Unknown';
    },
    cellClass: (params: { value: string | null | undefined }) => {
      const status = params.value;
      if (status === 'R') return 'action-resolved';
      if (status === 'D') return 'action-deleted';
      return '';
    },
  },
  {
    key: 'nm',
    field: 'nm',
    headerName: 'Item',
    minWidth: 100,
    flex: 1,
    cellRenderer: 'HistoryNameWithBadgeCellRenderer',
  },
  {
    key: 'amt',
    field: 'amt',
    headerName: 'Amount',
    width: 120,
    align: 'right',
    valueFormatter: (params: { value: number }) =>
      NumberUtils.formatCurrency(params.value ?? 0, currency),
  },
  {
    key: 'due',
    field: 'due',
    headerName: 'Due',
    width: 120,
    align: 'right',
  },
  {
    key: 'pd',
    field: 'pd',
    headerName: 'Paid',
    width: 120,
    align: 'right',
  },
  {
    key: 'dt',
    field: 'dt',
    headerName: 'Action Date',
    width: 200,
    align: 'right',
    valueFormatter: (params: { value: string | Date | number }) => {
      if (!params.value) return '';

      try {
        const date =
          params.value instanceof Date ? params.value : new Date(params.value);

        // Check if date is valid
        if (isNaN(date.getTime())) {
          return '';
        }

        return DateUtils.formatDateCompact(date, dateFormat);
      } catch {
        return '';
      }
    },
  },
];

interface HistoryItemsGridProps {
  historyItems?: HistoryItem[];
  selectedHistoryItem?: HistoryItem;
  onGridReady?: (params: GridReadyEvent) => void;
  columns?: DataGridColumn[];
  onRowSelect?: (item: HistoryItem) => void;
  onRowDoubleClick?: (item: HistoryItem) => void;
  onLoadMore?: () => void;
  hasMoreItems?: boolean;
}

const HistoryItemsGrid: React.FC<HistoryItemsGridProps> = ({
  historyItems = [],
  selectedHistoryItem,
  onGridReady,
  columns: providedColumns,
  onRowSelect,
  onRowDoubleClick,
  onLoadMore,
  hasMoreItems = false,
}) => {
  const { currency } = useApp();
  const { dateFormat } = useDateFormatContext();
  const gridApiRef = useRef<GridApi | null>(null);

  // Use refs for callbacks to avoid re-adding event listeners
  const onLoadMoreRef = useRef(onLoadMore);
  const hasMoreItemsRef = useRef(hasMoreItems);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMore;
    hasMoreItemsRef.current = hasMoreItems;
  }, [onLoadMore, hasMoreItems]);

  const columns =
    providedColumns || getHistoryColumns(currency, dateFormat, undefined);

  // Prepare rows with stable IDs (like PlannerGrid)
  const preparedRows = useMemo(() => {
    return historyItems.map((item, index) => ({
      ...item,
      index,
      id: item.id || `history-${index}`,
    }));
  }, [historyItems]);

  // Handle grid ready - set up scroll detection for load more
  const handleGridReady = useCallback(
    (params: GridReadyEvent) => {
      gridApiRef.current = params.api;

      // Listen to scroll end to detect when user reaches bottom
      const handleScrollEnd = (event: BodyScrollEndEvent) => {
        if (event.direction !== 'vertical') return;
        if (!onLoadMoreRef.current || !hasMoreItemsRef.current) return;

        const api = params.api;
        if (api.isDestroyed()) return;

        // Get scroll position info
        const lastRowIndex = api.getLastDisplayedRowIndex();
        const totalRows = api.getDisplayedRowCount();

        // Trigger load more when scrolled to last few rows
        if (lastRowIndex >= totalRows - 5) {
          onLoadMoreRef.current();
        }
      };

      params.api.addEventListener('bodyScrollEnd', handleScrollEnd);

      // Call parent's onGridReady if provided
      onGridReady?.(params);
    },
    [onGridReady]
  );

  return (
    <DataGrid
      columns={columns}
      rows={preparedRows}
      selectedRow={selectedHistoryItem}
      disableDragging={true}
      onGridReady={handleGridReady}
      onRowClick={(row) => onRowSelect?.(row as HistoryItem)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as HistoryItem)}
      gridId="history"
    />
  );
};

export default HistoryItemsGrid;
