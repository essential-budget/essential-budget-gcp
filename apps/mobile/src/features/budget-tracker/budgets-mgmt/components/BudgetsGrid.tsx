import React from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { EntityWithId } from '@/core/types';
import { arrowForward } from 'ionicons/icons';

interface BudgetsGridProps {
  budgets: Budget[];
  selectedBudget?: Budget;
  currentUserId?: string;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  onSelect?: (Budget: Budget) => void;
  onOpen?: (data: any) => void;
  onRowDoubleClick?: (budget: Budget) => void;
  className?: string;
}

const BudgetsGrid: React.FC<BudgetsGridProps> = ({
  budgets = [],
  selectedBudget,
  currentUserId,
  onReorder,
  onSelect,
  onOpen,
  onRowDoubleClick,
}) => {
  const columns: DataGridColumn[] = [
    {
      key: 'nm',
      field: 'nm',
      headerName: 'Budget',
      width: 150,
      minWidth: 150,
      flex: 1,
    },
    {
      key: 'share-info',
      headerName: 'Sharing',
      width: 150,
      minWidth: 120,
      cellRenderer: 'ShareIconCellRenderer',
      cellRendererParams: {
        currentUserId,
      },
    },
    {
      key: 'open-button',
      width: 80,
      cellRenderer: 'ButtonCellRenderer',
      cellRendererParams: {
        icon: arrowForward,
        ariaLabel: 'Open Budget',
        onClick: onOpen,
      },
    },
  ];

  return (
    <DataGrid
      data-testid="budgets-data-grid"
      columns={columns}
      rows={budgets}
      onReorder={onReorder}
      onRowClick={(row) => onSelect?.(row as Budget)}
      onRowDoubleClick={(row) => onRowDoubleClick?.(row as Budget)}
      selectedRow={selectedBudget}
      rowHeight={54}
      gridId="budgets"
    />
  );
};

export default BudgetsGrid;
