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
  onSelect?: (Budget: Budget) => void;
  onOpen?: (data: any) => void;
  onRowDoubleClick?: (budget: Budget) => void;
  className?: string;
}

const BudgetsGrid: React.FC<BudgetsGridProps> = ({
  budgets = [],
  selectedBudget,
  onReorder,
  onSelect,
  onOpen,
  onRowDoubleClick,
}) => {
  const { fontSize } = useFontSize();

  // Calculate scaled column widths based on font size
  const columns: DataGridColumn[] = useMemo(() => [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Budget',
      width: Math.round(150 * fontSize),
      minWidth: Math.round(150 * fontSize),
      flex: 1,
    },
    {
      key: 'share-info',
      headerName: 'Sharing',
      width: Math.round(150 * fontSize),
      minWidth: Math.round(120 * fontSize),
      cellRenderer: 'ShareIconCellRenderer',
    },
    {
      key: 'open-button',
      width: Math.round(80 * fontSize),
      cellRenderer: 'ButtonCellRenderer',
      cellRendererParams: {
        icon: arrowForward,
        ariaLabel: 'Open Budget',
        onClick: onOpen,
      },
    },
  ], [fontSize, onOpen]);

  return (
    <DataGrid
      data-testid="budgets-data-grid"
      columns={columns}
      rows={budgets}
      onReorder={onReorder}
      onRowClick={(row) => onSelect?.(row as Budget)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as Budget)}
      selectedRow={selectedBudget}
      gridId="budgets"
    />
  );
};

export default BudgetsGrid;
