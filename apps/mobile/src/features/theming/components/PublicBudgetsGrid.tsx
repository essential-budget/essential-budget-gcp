import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { DateUtils } from '@my-eb-app/shared';
import type { ProfileBudgetItem } from '@/services/api/entities/ProfileApiService';

interface PublicBudgetsGridProps {
  budgets: ProfileBudgetItem[];
  selectedBudget: ProfileBudgetItem | null;
  onRowClick: (budget: ProfileBudgetItem | null) => void;
  onRowDoubleClick: (budget: ProfileBudgetItem) => void;
  onToggleBookmark: (budget: ProfileBudgetItem) => void;
  onNavigate?: (budget: ProfileBudgetItem) => void;
}

const PublicBudgetsGrid: React.FC<PublicBudgetsGridProps> = ({
  budgets,
  selectedBudget,
  onRowClick,
  onRowDoubleClick,
  onToggleBookmark,
  onNavigate,
}) => {
  const columns: DataGridColumn[] = useMemo(() => {
    return [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        sortable: true,
      },
      {
        key: 'cur',
        field: 'cur',
        headerName: 'Currency',
        sortable: true,
      },
      {
        key: 'madePublicAt',
        field: 'madePublicAt',
        headerName: 'Published',
        sortable: true,
        valueFormatter: (params) => {
          if (!params.value) return '';
          return DateUtils.formatDate(new Date(params.value));
        },
      },
      {
        key: 'ai',
        field: 'ai',
        headerName: 'AI',
        sortable: true,
        cellRenderer: 'AICellRenderer',
      },
      {
        key: 'actions',
        headerName: 'Actions',
        width: 150,
        cellRenderer: 'CommunityActionsCellRenderer',
        cellRendererParams: {
          onToggleBookmark: (row: Record<string, unknown>) =>
            onToggleBookmark(row as unknown as ProfileBudgetItem),
          onNavigate: onNavigate
            ? (row: Record<string, unknown>) =>
                onNavigate(row as unknown as ProfileBudgetItem)
            : undefined,
          showNavigate: !!onNavigate,
          showLike: false, // Budget likes not implemented yet
        },
      },
    ];
  }, [onToggleBookmark, onNavigate]);

  return (
    <DataGrid
      columns={columns}
      rows={budgets}
      selectedRow={selectedBudget}
      onRowClick={(row) => onRowClick(row as ProfileBudgetItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as ProfileBudgetItem)}
      disableDragging
      gridId="public-budgets-grid-profile"
      serverSorted
    />
  );
};

export default PublicBudgetsGrid;
