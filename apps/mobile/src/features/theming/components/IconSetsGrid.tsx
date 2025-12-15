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
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        minWidth: 50,
        sortable: true,
        flex: 1,
      },
      {
        key: 'lineThk',
        field: 'lineThk',
        headerName: 'Line',
        minWidth: 50,
        width: 100,
        sortable: true,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        minWidth: 50,
        width: 100,
        align: 'right',
        sortable: true,
      },
    );

    // Add created date column
    baseColumns.push({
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
    });

    // Add revoked column for my icon sets only (after Created)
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

    // Add actions column at the end (always last)
    if (segment === 'community') {
      // Community: Heart, Star, Arrow in one column
      baseColumns.push({
        key: 'actions',
        headerName: 'Actions',
        minWidth: 50,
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
        minWidth: 80,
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
  }, [segment, onOpenIconSet, onToggleBookmark, onToggleLike]);

  return (
    <DataGrid
      columns={columns}
      rows={iconSets}
      selectedRow={selectedIconSet}
      onRowClick={(row) => onRowClick(row as IconSetListItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as IconSetListItem)}
      disableDragging
      gridId={`icon-sets-grid-${segment}`}
      serverSorted={segment === 'community'}
    />
  );
};

export default IconSetsGrid;
