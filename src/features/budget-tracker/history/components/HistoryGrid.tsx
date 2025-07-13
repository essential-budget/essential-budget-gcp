import React from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { DateUtils } from '@/core/utils/DateUtils';
import { GridReadyEvent, IDatasource } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './HistoryGrid.scss';
import './ParentItemCell.scss';

export const getHistoryColumns = (
  currency: string,
  onShowItemInfo?: (itemId: string, historyStatus?: string) => void,
  getCurrentItemName?: (itemId: string) => string,
): DataGridColumn[] => [
  {
    key: 'sts',
    field: 'sts',
    headerName: 'Action',
    width: 100,
    valueFormatter: (params: { value: string }) => {
      const status = params.value;
      if (status === 'R') return 'Resolved';
      if (status === 'D') return 'Deleted';
      return status || '';
    },
    cellClass: (params: any) => {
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
    valueFormatter: (params: any) =>
      `${params.value ?? ''} (${params.data?.pos ?? ''})`,
  },
  {
    key: 'parentItem',
    field: 'nm',
    headerName: 'Parent Item',
    width: 200,
    minWidth: 150,
    cellClass: 'parent-item-cell',
    cellRenderer: 'parentItemCellRenderer',
    cellRendererParams: {
      getCurrentItemName,
      onShowItemInfo,
    },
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
    headerName: 'Action Time',
    width: 200,
    align: 'right',
    valueFormatter: (params: any) => {
      return DateUtils.formatDateTime(params.value);
    },
  },
];

interface HistoryItemsGridProps {
  onGridReady?: (params: GridReadyEvent) => void;
  useInfiniteScroll?: boolean;
  datasource?: IDatasource;
  columns?: DataGridColumn[];
  onRowSelect?: (item: any) => void;
  onShowItemInfo?: (itemId: string, historyStatus?: string) => void;
  getCurrentItemName?: (itemId: string) => string;
}

const HistoryItemsGrid: React.FC<HistoryItemsGridProps> = ({
  onGridReady,
  useInfiniteScroll = false,
  datasource,
  columns: providedColumns,
  onRowSelect,
  onShowItemInfo,
  getCurrentItemName,
}) => {
  const { currency } = useApp();

  const columns = providedColumns || getHistoryColumns(currency, onShowItemInfo, getCurrentItemName);

  return (
    <DataGrid
      columns={columns}
      disableDragging={true}
      onGridReady={onGridReady}
      infiniteScroll={useInfiniteScroll}
      datasource={datasource}
      onRowClick={onRowSelect}
    />
  );
};

export default HistoryItemsGrid;
