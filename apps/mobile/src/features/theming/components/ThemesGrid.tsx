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
  onSettingsReady?: (openSettings: () => void) => void;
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
  onSettingsReady,
}) => {
  // Only enable column sorting for "my" segment (client-side)
  // Community uses dropdown for server-side sorting
  const enableColumnSorting = segment === 'my';

  const columns: DataGridColumn[] = useMemo(() => {
    const baseColumns: DataGridColumn[] = [];

    // Add creator column for community segment only (before name)
    if (segment === 'community') {
      baseColumns.push({
        key: 'creatorUn',
        field: 'creatorUn',
        headerName: 'Creator',
        valueFormatter: (params) => params.value || 'Unknown User',
      });
    }

    baseColumns.push(
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        sortable: enableColumnSorting,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        sortable: enableColumnSorting,
      },
      {
        key: 'crt',
        field: 'crt',
        headerName: 'Created',
        align: 'right',
        sortable: enableColumnSorting,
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
        // maxWidth: 90,
        sortable: enableColumnSorting,
        cellRenderer: 'RevokedCellRenderer',
      });
    }

    // Add downloads and likes columns for community themes only
    if (segment === 'community') {
      baseColumns.push(
        {
          key: 'dlCnt',
          field: 'dlCnt',
          headerName: 'Downloads',
          align: 'right',
          valueFormatter: (params) => String(params.value ?? 0),
        },
        {
          key: 'likeCnt',
          field: 'likeCnt',
          headerName: 'Likes',
          align: 'right',
          valueFormatter: (params) => String(params.value ?? 0),
        },
      );
    }

    // AI column comes after revoked/downloads
    baseColumns.push({
      key: 'ai',
      field: 'ai',
      headerName: 'AI',
      // maxWidth: 60,
      sortable: enableColumnSorting,
      cellRenderer: 'AICellRenderer',
    });

    // Add actions column for community segment (Heart, Star - no navigate for themes)
    if (segment === 'community') {
      baseColumns.push({
        key: 'actions',
        headerName: 'Actions',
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
  }, [
    segment,
    enableColumnSorting,
    onOpenTheme,
    onToggleBookmark,
    onToggleLike,
  ]);

  return (
    <DataGrid
      columns={columns}
      rows={themes}
      selectedRow={selectedTheme}
      onRowClick={(row) => onRowClick(row as ThemeListItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as ThemeListItem)}
      disableDragging
      gridId={`themes-grid-${segment}`}
      onSettingsReady={onSettingsReady}
    />
  );
};

export default ThemesGrid;
