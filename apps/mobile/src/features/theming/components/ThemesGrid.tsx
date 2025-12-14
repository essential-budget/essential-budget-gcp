import React, { useMemo } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface ThemesGridProps {
  themes: ThemeListItem[];
  selectedTheme: ThemeListItem | null;
  segment: 'my' | 'community';
  onRowClick: (theme: ThemeListItem | null) => void;
  onRowDoubleClick: (theme: ThemeListItem) => void;
}

const ThemesGrid: React.FC<ThemesGridProps> = ({
  themes,
  selectedTheme,
  segment,
  onRowClick,
  onRowDoubleClick,
}) => {
  const columns: DataGridColumn[] = useMemo(() => {
    const baseColumns: DataGridColumn[] = [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        flex: 1,
      },
      {
        key: 'desc',
        field: 'desc',
        headerName: 'Description',
        flex: 1,
      },
    ];

    // Add likes and copies columns for community segment only
    if (segment === 'community') {
      baseColumns.push(
        {
          key: 'likeCnt',
          field: 'likeCnt',
          headerName: 'Likes',
          width: 140,
          align: 'right',
        },
        {
          key: 'cpCnt',
          field: 'cpCnt',
          headerName: 'Copies',
          width: 140,
          align: 'right',
        },
      );
    }

    baseColumns.push({
      key: 'ai',
      field: 'ai',
      headerName: 'AI',
      width: 60,
      cellRenderer: 'AICellRenderer',
    });

    return baseColumns;
  }, [segment]);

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
