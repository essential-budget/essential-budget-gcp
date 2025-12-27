import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { useTheme } from '@/core/contexts/ThemeContext';
import { getCategoryColor, type CategoryForColor } from '@my-eb-app/shared';

interface ItemsGridProps {
  items: Item[];
  categories: Category[];
  selectedItem?: Item;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  disableDragging?: boolean;
  onSelect?: (item: Item) => void;
  onEdit?: (item: Item) => void;
  className?: string;
  onSettingsReady?: (openSettings: () => void) => void;
}

const ItemsGrid: React.FC<ItemsGridProps> = ({
  items = [],
  categories,
  selectedItem,
  onReorder,
  disableDragging,
  onSelect,
  onEdit,
  onSettingsReady,
}) => {
  const { palette, backgroundColor } = useTheme();

  const columns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Item',
    },
    {
      key: 'typ',
      field: 'category.typ',
      headerName: 'Type',
      valueFormatter: (params: { value: string }) =>
        params.value === 'I'
          ? 'Income'
          : params.value === 'T'
            ? 'Transfer'
            : 'Expense',
    },
    {
      key: 'catNm',
      field: 'category.nm',
      headerName: 'Category',
    },
    {
      key: 'actNm',
      field: 'account.nm',
      headerName: 'Account',
    },
    {
      key: 'auto',
      field: 'auto',
      headerName: 'Auto Pay',
      // maxWidth: 120,
      align: 'center',
      cellRenderer: 'AutoPayCellRenderer',
    },
    {
      key: 'trk',
      field: 'trk',
      headerName: 'Transaction Tracking',
      align: 'center',
      cellRenderer: 'TrackingCellRenderer',
    },
  ];

  // Convert categories to CategoryForColor format for color resolution
  const categoriesForColor = useMemo(
    () =>
      categories.map((c) => ({
        id: c.id,
        typ: c.typ,
        sort: c.sort,
        par: c.par,
      })) as (CategoryForColor & { id: string })[],
    [categories],
  );

  // Prepare rows with category visual properties at top level for DataGrid
  const preparedRows = useMemo(() => {
    const context = { palette, backgroundColor };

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
      .map((item) => {
        // Get dynamic color from theme palette
        const categoryForColor = {
          id: item.category.id,
          typ: item.category.typ,
          sort: item.category.sort,
          par: item.category.par,
        };
        const dynamicColor = getCategoryColor(
          categoryForColor,
          categoriesForColor,
          context,
        );

        return {
          ...item,
          // Icons come from the category (safe to access after filter)
          icn: item.category.icn,
          clr: dynamicColor,
        };
      });
  }, [items, categoriesForColor, palette, backgroundColor]);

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
      onSettingsReady={onSettingsReady}
    />
  );
};

export default ItemsGrid;
