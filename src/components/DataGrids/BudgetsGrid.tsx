/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';
import DataGrid, { DataGridColumn } from '@/components/DataGrids/base/DataGrid';
import { Budget } from '@/types/BudgetsModel';
import { EntityWithId } from './base/types';
import { arrowForward } from 'ionicons/icons';

interface BudgetsGridProps {
  budgets: Budget[];
  selectedBudget?: Budget;
  onReorder?: (draggedData: EntityWithId, toIndex: number) => void;
  onSelect?: (Budget: Budget) => void;
  onOpen?: (data: any) => void;
  className?: string;
}

const BudgetsGrid: React.FC<BudgetsGridProps> = ({
  budgets = [],
  selectedBudget,
  onReorder,
  onSelect,
  onOpen,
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
      selectedRow={selectedBudget}
      rowHeight={54}
    />
  );
};

export default BudgetsGrid;
