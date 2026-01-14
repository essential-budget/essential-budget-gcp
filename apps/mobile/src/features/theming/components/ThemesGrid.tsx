import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';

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
  const { dateFormat } = useDateFormatContext();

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
        flex: 1.5,
        valueFormatter: (params) => params.value || 'Unknown User',
      });
    }

    baseColumns.push(
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        flex: 1.5,
        sortable: enableColumnSorting,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        flex: 8,
        sortable: enableColumnSorting,
      },
      {
        key: 'crt',
        field: 'crt',
        headerName: 'Created',
        flex: 1,
        align: 'right',
        sortable: enableColumnSorting,
        valueFormatter: (params) => {
          if (!params.value) return '';
          return DateUtils.formatDate(new Date(params.value), dateFormat);
        },
      },
    );

    // Add revoked column for my themes only (before AI column)
    if (segment === 'my') {
      baseColumns.push({
        key: 'revoked',
        field: 'revoked',
        headerName: 'Revoked',
        flex: 1,
        align: 'center',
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
          flex: 1,
          align: 'center',
          valueFormatter: (params) => String(params.value ?? 0),
        },
        {
          key: 'likeCnt',
          field: 'likeCnt',
          headerName: 'Likes',
          flex: 1,
          align: 'center',
          valueFormatter: (params) => String(params.value ?? 0),
        },
      );
    }

    // AI column comes after revoked/downloads
    baseColumns.push({
      key: 'ai',
      field: 'ai',
      headerName: 'AI',
      flex: 0.5,
      align: 'center',
      sortable: enableColumnSorting,
      cellRenderer: 'AICellRenderer',
    });

    // No actions column for community themes - like/bookmark moved to toolbar

    return baseColumns;
  }, [
    segment,
    enableColumnSorting,
    dateFormat,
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
