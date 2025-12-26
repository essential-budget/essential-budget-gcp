import React, { useMemo } from 'react';
import { arrowForward } from 'ionicons/icons';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

interface IconSetsGridProps {
  iconSets: IconSetListItem[];
  selectedIconSet: IconSetListItem | null;
  segment: 'my' | 'community';
  onRowClick: (iconSet: IconSetListItem | null) => void;
  onRowDoubleClick: (iconSet: IconSetListItem) => void;
  onOpenIconSet: (iconSet: IconSetListItem) => void;
  onToggleBookmark: (iconSet: IconSetListItem) => void;
  onToggleLike?: (iconSet: IconSetListItem) => void;
  onSettingsReady?: (openSettings: () => void) => void;
}

const IconSetsGrid: React.FC<IconSetsGridProps> = ({
  iconSets,
  selectedIconSet,
  segment,
  onRowClick,
  onRowDoubleClick,
  onOpenIconSet,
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
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        sortable: enableColumnSorting,
      },
      {
        key: 'lineThk',
        field: 'lineThk',
        headerName: 'Line',
        sortable: enableColumnSorting,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        align: 'right',
        sortable: enableColumnSorting,
      },
    );

    // Add created date column
    baseColumns.push({
      key: 'crt',
      field: 'crt',
      headerName: 'Created',
      align: 'right',
      sortable: enableColumnSorting,
      valueFormatter: (params) => {
        if (!params.value) return '';
        return DateUtils.formatDate(new Date(params.value));
      },
    });

    // Add revoked column for my icon sets only (after Created)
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

    // Add downloads and likes columns for community icon sets only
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

    // Add actions column at the end (always last)
    if (segment === 'community') {
      // Community: Heart, Star, Arrow in one column
      baseColumns.push({
        key: 'actions',
        headerName: 'Actions',
        width: 140,
        cellRenderer: 'CommunityActionsCellRenderer',
        cellRendererParams: {
          onToggleLike: (row: Record<string, unknown>) =>
            onToggleLike?.(row as IconSetListItem),
          onToggleBookmark: (row: Record<string, unknown>) =>
            onToggleBookmark(row as IconSetListItem),
          onNavigate: (row: Record<string, unknown>) =>
            onOpenIconSet(row as IconSetListItem),
          showNavigate: true,
        },
      });
    } else {
      // My icon sets: just the arrow button
      baseColumns.push({
        key: 'open-button',
        headerName: 'Actions',
        width: 80,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Icon Set',
          onClick: (row: Record<string, unknown>) =>
            onOpenIconSet(row as IconSetListItem),
        },
      });
    }

    return baseColumns;
  }, [
    segment,
    enableColumnSorting,
    onOpenIconSet,
    onToggleBookmark,
    onToggleLike,
  ]);

  return (
    <DataGrid
      columns={columns}
      rows={iconSets}
      selectedRow={selectedIconSet}
      onRowClick={(row) => onRowClick(row as IconSetListItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as IconSetListItem)}
      disableDragging
      gridId={`icon-sets-grid-${segment}`}
      onSettingsReady={onSettingsReady}
    />
  );
};

export default IconSetsGrid;
