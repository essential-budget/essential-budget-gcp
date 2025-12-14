import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { arrowForward } from 'ionicons/icons';
import { useFontSize } from '@/core/hooks/useFontSize';

interface BudgetsGridProps {
  budgets: Budget[];
  selectedBudget?: Budget;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  onSelect?: (budget: Budget | null) => void;
  onOpen?: (data: any) => void;
  onRowDoubleClick?: (budget: Budget) => void;
  className?: string;
  /** Map of theme ID to theme name for display */
  themeNames?: Map<string, string>;
  /** Map of icon set ID to icon set name for display */
  iconSetNames?: Map<string, string>;
}

const BudgetsGrid: React.FC<BudgetsGridProps> = ({
  budgets = [],
  selectedBudget,
  onReorder,
  onSelect,
  onOpen,
  onRowDoubleClick,
  themeNames,
  iconSetNames,
}) => {
  const { fontSize } = useFontSize();

  // Calculate scaled column widths based on font size
  const columns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Budget',
        minWidth: 50,
        flex: 1,
      },
      {
        key: 'theme',
        field: 'thmId',
        headerName: 'Theme',
        minWidth: 50,
        width: 200,
        valueFormatter: ({ value }) => {
          if (!value) return 'Default';
          return themeNames?.get(value) || 'Custom';
        },
      },
      {
        key: 'iconSet',
        field: 'icnSetId',
        headerName: 'Icon Set',
        minWidth: 50,
        width: 200,
        valueFormatter: ({ value }) => {
          if (!value) return 'Default';
          return iconSetNames?.get(value) || 'Custom';
        },
      },
      // {
      //   key: 'share-info',
      //   headerName: 'Sharing',
      //   width: 150,
      //   minWidth: 120,
      //   cellRenderer: 'ShareIconCellRenderer',
      // },
      {
        key: 'open-button',
        minWidthidth: 60,
        width: 60,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Budget',
          onClick: onOpen,
        },
      },
    ],
    [fontSize, onOpen, themeNames, iconSetNames],
  );

  return (
    <DataGrid
      data-testid="budgets-data-grid"
      columns={columns}
      rows={budgets}
      onReorder={onReorder}
      onRowClick={(row) => onSelect?.(row as Budget | null)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as Budget)}
      selectedRow={selectedBudget}
      gridId="budgets"
    />
  );
};

export default BudgetsGrid;
