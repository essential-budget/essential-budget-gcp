import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Flow, Category } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { useTheme } from '@/core/contexts/ThemeContext';
import { getCategoryColor, type CategoryForColor } from '@my-eb-app/shared';

interface FlowsGridProps {
  flows: Flow[];
  categories: Category[];
  selectedFlow?: Flow;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  disableDragging?: boolean;
  showIconColumn?: boolean;
  onSelect?: (flow: Flow) => void;
  onEdit?: (flow: Flow) => void;
  className?: string;
  onSettingsReady?: (openSettings: () => void) => void;
}

const FlowsGrid: React.FC<FlowsGridProps> = ({
  flows = [],
  categories,
  selectedFlow,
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
      headerName: 'Flow',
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

    return flows
      .filter((flow) => {
        // Filter out flows with missing category or account references
        // This prevents crashes when data is corrupted
        if (!flow.category) {
          console.error('Flow missing category reference:', flow.id, flow.nm);
          return false;
        }
        if (!flow.account) {
          console.error('Flow missing account reference:', flow.id, flow.nm);
          return false;
        }
        return true;
      })
      .map((flow) => {
        // Look up current category from props (updated via SSE) instead of
        // embedded flow.category which may be stale
        const currentCategory =
          categoryMap.get(flow.category.id) || flow.category;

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
          ...flow,
          // Use category from props for real-time SSE updates
          category: currentCategory,
          icn: currentCategory.icn,
          clr: dynamicColor,
        };
      });
  }, [flows, categoryMap, categoriesForColor, palette, backgroundColor]);

  return (
    <DataGrid
      data-testid="items-data-grid"
      columns={columns}
      rows={preparedRows}
      onReorder={onReorder}
      disableDragging={disableDragging}
      showIconColumn={showIconColumn}
      onRowClick={(row) => onSelect?.(row as Flow)}
      onRowDoubleClick={(row) => onEdit?.(row as Flow)}
      selectedRow={selectedFlow}
      gridId="items"
      onSettingsReady={onSettingsReady}
    />
  );
};

export default FlowsGrid;
