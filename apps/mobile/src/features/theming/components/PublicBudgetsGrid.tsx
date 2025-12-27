import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import type { ProfileBudgetItem } from '@/services/api/entities/ProfileApiService';

interface PublicBudgetsGridProps {
  budgets: ProfileBudgetItem[];
  selectedBudget: ProfileBudgetItem | null;
  onRowClick: (budget: ProfileBudgetItem | null) => void;
  onRowDoubleClick: (budget: ProfileBudgetItem) => void;
  onToggleBookmark: (budget: ProfileBudgetItem) => void;
  onToggleLike?: (budget: ProfileBudgetItem) => void;
  onNavigate?: (budget: ProfileBudgetItem) => void;
  /** Hide like/bookmark buttons (e.g., on own profile) */
  hideActions?: boolean;
  onSettingsReady?: (openSettings: () => void) => void;
}

const PublicBudgetsGrid: React.FC<PublicBudgetsGridProps> = ({
  budgets,
  selectedBudget,
  onRowClick,
  onRowDoubleClick,
  onToggleBookmark,
  onToggleLike,
  onNavigate,
  hideActions = false,
  onSettingsReady,
}) => {
  const { dateFormat } = useDateFormatContext();

  const columns: DataGridColumn[] = useMemo(() => {
    const cols: DataGridColumn[] = [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        sortable: true,
      },
      {
        key: 'madePublicAt',
        field: 'madePublicAt',
        headerName: 'Published',
        sortable: true,
        valueFormatter: (params) => {
          if (!params.value) return '';
          return DateUtils.formatDate(new Date(params.value), dateFormat);
        },
      },
      {
        key: 'likeCnt',
        field: 'likeCnt',
        headerName: 'Likes',
        sortable: true,
        width: 80,
      },
    ];

    // Only show actions column if not hiding actions
    if (!hideActions) {
      cols.push({
        key: 'actions',
        headerName: 'Actions',
        align: 'center',
        cellRenderer: 'CommunityActionsCellRenderer',
        cellRendererParams: {
          onToggleLike: onToggleLike
            ? (row: Record<string, unknown>) =>
                onToggleLike(row as unknown as ProfileBudgetItem)
            : undefined,
          onToggleBookmark: (row: Record<string, unknown>) =>
            onToggleBookmark(row as unknown as ProfileBudgetItem),
          onNavigate: onNavigate
            ? (row: Record<string, unknown>) =>
                onNavigate(row as unknown as ProfileBudgetItem)
            : undefined,
          showNavigate: !!onNavigate,
          showLike: !!onToggleLike,
        },
      });
    }

    return cols;
  }, [dateFormat, onToggleBookmark, onToggleLike, onNavigate, hideActions]);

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
      onSettingsReady={onSettingsReady}
    />
  );
};

export default PublicBudgetsGrid;
