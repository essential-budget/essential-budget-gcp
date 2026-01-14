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
  showIconColumn?: boolean;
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
  showIconColumn,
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
      flex: 3,
    },
    {
      key: 'typ',
      field: 'category.typ',
      headerName: 'Type',
      flex: 2,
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
      flex: 2,
    },
    {
      key: 'actNm',
      field: 'account.nm',
      headerName: 'Account',
      flex: 2,
    },
    {
      key: 'auto',
      field: 'auto',
      headerName: 'Auto Pay',
      flex: 1,
      align: 'center',
      cellRenderer: 'AutoPayCellRenderer',
    },
    {
      key: 'trk',
      field: 'trk',
      headerName: 'Transaction Tracking',
      flex: 1,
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

  // Build category lookup map for real-time updates (SSE category changes)
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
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
        // Look up current category from props (updated via SSE) instead of
        // embedded item.category which may be stale
        const currentCategory =
          categoryMap.get(item.category.id) || item.category;

        // Get dynamic color from theme palette
        const categoryForColor = {
          id: currentCategory.id,
          typ: currentCategory.typ,
          sort: currentCategory.sort,
          par: currentCategory.par,
        };
        const dynamicColor = getCategoryColor(
          categoryForColor,
          categoriesForColor,
          context,
        );

        return {
          ...item,
          // Use category from props for real-time SSE updates
          category: currentCategory,
          icn: currentCategory.icn,
          clr: dynamicColor,
        };
      });
  }, [items, categoryMap, categoriesForColor, palette, backgroundColor]);

  return (
    <DataGrid
      data-testid="items-data-grid"
      columns={columns}
      rows={preparedRows}
      onReorder={onReorder}
      disableDragging={disableDragging}
      showIconColumn={showIconColumn}
      onRowClick={(row) => onSelect?.(row as Item)}
      onRowDoubleClick={(row) => onEdit?.(row as Item)}
      selectedRow={selectedItem}
      gridId="items"
      onSettingsReady={onSettingsReady}
    />
  );
};

export default ItemsGrid;
