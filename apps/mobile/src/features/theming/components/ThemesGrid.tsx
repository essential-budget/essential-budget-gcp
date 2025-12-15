import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

interface ThemesGridProps {
  themes: ThemeListItem[];
  selectedTheme: ThemeListItem | null;
  segment: 'my' | 'community';
  onRowClick: (theme: ThemeListItem | null) => void;
  onRowDoubleClick: (theme: ThemeListItem) => void;
  onOpenTheme: (theme: ThemeListItem) => void;
  onToggleBookmark: (theme: ThemeListItem) => void;
  onToggleLike?: (theme: ThemeListItem) => void;
}

const ThemesGrid: React.FC<ThemesGridProps> = ({
  themes,
  selectedTheme,
  segment,
  onRowClick,
  onRowDoubleClick,
  onOpenTheme,
  onToggleBookmark,
  onToggleLike,
}) => {
  const columns: DataGridColumn[] = useMemo(() => {
    const baseColumns: DataGridColumn[] = [];

    // Add creator column for community segment only (before name)
    if (segment === 'community') {
      baseColumns.push({
        key: 'creatorUn',
        field: 'creatorUn',
        headerName: 'Creator',
        minWidth: 50,
        width: 150,
        sortable: true,
      });
    }

    baseColumns.push(
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 50,
        width: 200,
        sortable: true,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        sortable: true,
        minWidth: 50,
        flex: 1,
      },
      {
        key: 'crt',
        field: 'crt',
        headerName: 'Created',
        minWidth: 50,
        width: 130,
        sortable: true,
        valueFormatter: (params) => {
          if (!params.value) return '';
          return DateUtils.formatDate(new Date(params.value));
        },
      },
    );

    // Add revoked column for my themes only (before AI column)
    if (segment === 'my') {
      baseColumns.push({
        key: 'revoked',
        field: 'revoked',
        headerName: 'Revoked',
        minWidth: 50,
        width: 90,
        sortable: true,
        cellRenderer: 'RevokedCellRenderer',
      });
    }

    // AI column comes after revoked
    baseColumns.push({
      key: 'ai',
      field: 'ai',
      headerName: 'AI',
      minWidth: 50,
      width: 60,
      sortable: true,
      cellRenderer: 'AICellRenderer',
    });

    // Add actions column for community segment (Heart, Star - no navigate for themes)
    if (segment === 'community') {
      baseColumns.push({
        key: 'actions',
        headerName: 'Actions',
        minWidth: 100,
        width: 100,
        cellRenderer: 'CommunityActionsCellRenderer',
        cellRendererParams: {
          onToggleLike: (row: Record<string, unknown>) =>
            onToggleLike?.(row as ThemeListItem),
          onToggleBookmark: (row: Record<string, unknown>) =>
            onToggleBookmark(row as ThemeListItem),
          showNavigate: false,
        },
      });
    }

    return baseColumns;
  }, [segment, onOpenTheme, onToggleBookmark, onToggleLike]);

  return (
    <DataGrid
      columns={columns}
      rows={themes}
      selectedRow={selectedTheme}
      onRowClick={(row) => onRowClick(row as ThemeListItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as ThemeListItem)}
      disableDragging
      gridId={`themes-grid-${segment}`}
      serverSorted={segment === 'community'}
    />
  );
};

export default ThemesGrid;
