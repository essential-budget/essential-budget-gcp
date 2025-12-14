import React, { useMemo } from 'react';
import { arrowForward } from 'ionicons/icons';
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
        width: 150,
        sortable: true,
      });
    }

    baseColumns.push(
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        flex: 1,
        sortable: true,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        flex: 1,
        sortable: true,
      },
    );

    // Add Bookmark column for community segment only
    if (segment === 'community') {
      baseColumns.push({
        key: 'isBookmarked',
        field: 'isBookmarked',
        headerName: 'Bookmark',
        width: 100,
        sortable: true,
        cellRenderer: 'StarCellRenderer',
        cellRendererParams: {
          onClick: (row: Record<string, unknown>) =>
            onToggleBookmark(row as ThemeListItem),
        },
      });
    }

    // Add likes columns for community segment only
    if (segment === 'community') {
      baseColumns.push(
        {
          key: 'likeCnt',
          field: 'likeCnt',
          headerName: 'Likes',
          width: 100,
          align: 'right',
          sortable: true,
        },
        {
          key: 'isLiked',
          field: 'isLiked',
          headerName: 'Like',
          width: 80,
          sortable: true,
          cellRenderer: 'LikedCellRenderer',
          cellRendererParams: {
            onClick: (row: Record<string, unknown>) =>
              onToggleLike?.(row as ThemeListItem),
          },
        },
      );
    }

    // Add revoked column for my themes only
    if (segment === 'my') {
      baseColumns.push({
        key: 'revoked',
        field: 'revoked',
        headerName: 'Revoked',
        width: 90,
        sortable: true,
        cellRenderer: 'RevokedCellRenderer',
      });
    }

    baseColumns.push(
      {
        key: 'ai',
        field: 'ai',
        headerName: 'AI',
        width: 60,
        sortable: true,
        cellRenderer: 'AICellRenderer',
      },
      {
        key: 'crt',
        field: 'crt',
        headerName: 'Created',
        width: 110,
        sortable: true,
        valueFormatter: (params) => {
          if (!params.value) return '';
          return DateUtils.formatDate(new Date(params.value));
        },
      },
      // Arrow button - always last column (not sortable)
      {
        key: 'open-button',
        width: 60,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Theme',
          onClick: (row: Record<string, unknown>) =>
            onOpenTheme(row as ThemeListItem),
        },
      },
    );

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
      gridId="themes-grid"
    />
  );
};

export default ThemesGrid;
