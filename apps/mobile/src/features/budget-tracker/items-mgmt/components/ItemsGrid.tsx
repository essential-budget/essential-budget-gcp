import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Item } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';

interface ItemsGridProps {
  items: Item[];
  selectedItem?: Item;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  disableDragging?: boolean;
  onSelect?: (item: Item) => void;
  onEdit?: (item: Item) => void;
  className?: string;
}

const ItemsGrid: React.FC<ItemsGridProps> = ({
  items = [],
  selectedItem,
  onReorder,
  disableDragging,
  onSelect,
  onEdit,
}) => {
  const columns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Item',
      minWidth: 100,
      flex: 1,
    },
    {
      key: 'typ',
      field: 'category.typ',
      headerName: 'Type',
      width: 100,
      valueFormatter: (params: { value: string }) =>
        params.value === 'I' ? 'Income' : params.value === 'T' ? 'Transfer' : 'Expense',
    },
    {
      key: 'catNm',
      field: 'category.nm',
      headerName: 'Category',
      width: 150,
    },
    {
      key: 'actNm',
      field: 'account.nm',
      headerName: 'Account',
      width: 150,
    },
    {
      key: 'auto',
      field: 'auto',
      headerName: 'Auto Pay',
      width: 100,
      align: 'center',
      cellRenderer: 'AutoPayCellRenderer',
    },
  ];

  // Prepare rows with category visual properties at top level for DataGrid
  const preparedRows = useMemo(() => {
    return items
      .filter((item) => {
        // Filter out items with missing category or account references
        // This prevents crashes when data is corrupted
        if (!item.category) {
          console.error('Item missing category reference:', item.id, item.nm);
          return false;
        }
        if (!item.account) {
          console.error('Item missing account reference:', item.id, item.nm);
          return false;
        }
        return true;
      })
      .map((item) => ({
        ...item,
        // Icons come from the category (safe to access after filter)
        icn: item.category.icn,
        clr: item.category.clr,
        bg: item.category.bg,
      }));
  }, [items]);

  return (
    <DataGrid
      data-testid="items-data-grid"
      columns={columns}
      rows={preparedRows}
      onReorder={onReorder}
      disableDragging={disableDragging}
      onRowClick={(row) => onSelect?.(row as Item)}
      onRowDoubleClick={(row) => onEdit?.(row as Item)}
      selectedRow={selectedItem}
      gridId="items"
    />
  );
};

export default ItemsGrid;
