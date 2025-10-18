import React from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils, DateFormatType } from '@my-eb-app/shared';
import { GridReadyEvent, IDatasource } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';
import './HistoryGrid.scss';

export const getHistoryColumns = (
  currency: string,
  dateFormat: DateFormatType,
  onShowItemInfo?: (historyItem: HistoryItem) => void,
): DataGridColumn[] => [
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
    width: 150,
    minWidth: 150,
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
        const date = params.value instanceof Date ? params.value : new Date(params.value);

        // Check if date is valid
        if (isNaN(date.getTime())) {
          return '';
        }

        return DateUtils.formatDateCompact(date, dateFormat);
      } catch (error) {
        return '';
      }
    },
  },
];

interface HistoryItemsGridProps {
  onGridReady?: (params: GridReadyEvent) => void;
  useInfiniteScroll?: boolean;
  datasource?: IDatasource;
  columns?: DataGridColumn[];
  onRowSelect?: (item: HistoryItem) => void;
  onRowDoubleClick?: (item: HistoryItem) => void;
}

const HistoryItemsGrid: React.FC<HistoryItemsGridProps> = ({
  onGridReady,
  useInfiniteScroll = false,
  datasource,
  columns: providedColumns,
  onRowSelect,
  onRowDoubleClick,
}) => {
  const { currency } = useApp();
  const { dateFormat } = useDateFormatContext();

  const columns = providedColumns || getHistoryColumns(currency, dateFormat, undefined);

  return (
    <DataGrid
      columns={columns}
      disableDragging={true}
      onGridReady={onGridReady}
      infiniteScroll={useInfiniteScroll}
      datasource={datasource}
      onRowClick={(row) => onRowSelect?.(row as HistoryItem)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as HistoryItem)}
      gridId="history"
    />
  );
};

export default HistoryItemsGrid;
