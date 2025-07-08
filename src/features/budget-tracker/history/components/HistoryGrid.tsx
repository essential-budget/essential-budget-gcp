import React from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { GridReadyEvent, IDatasource } from 'ag-grid-community';
import { useApp } from '@/core/features/app/contexts/AppContext';

interface HistoryItemsGridProps {
  onGridReady?: (params: GridReadyEvent) => void;
  useInfiniteScroll?: boolean;
  datasource?: IDatasource;
}

const HistoryItemsGrid: React.FC<HistoryItemsGridProps> = ({
  onGridReady,
  useInfiniteScroll = false,
  datasource,
}) => {
  const { currency } = useApp();

  const columns: DataGridColumn[] = [
    // {
    //   key: 'id',
    //   field: 'id',
    //   headerName: 'ID',
    //   width: 80,
    // },
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Item',
      width: 150,
      minWidth: 150,
      flex: 1,
    },
    {
      key: 'catNm',
      field: 'catNm',
      headerName: 'Category',
      width: 150,
    },
    {
      key: 'actNm',
      field: 'actNm',
      headerName: 'Account',
      width: 150,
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
      headerName: 'Resolved',
      width: 120,
      align: 'right',
    },
  ];

  return (
    <DataGrid
      columns={columns}
      disableDragging={true}
      onGridReady={onGridReady}
      infiniteScroll={useInfiniteScroll}
      datasource={datasource}
    />
  );
};

export default HistoryItemsGrid;
