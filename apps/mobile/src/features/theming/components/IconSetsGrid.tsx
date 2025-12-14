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
        width: 150,
        sortable: true,
      });
    }

    baseColumns.push(
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 150,
        flex: 1,
        sortable: true,
      },
      {
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        minWidth: 100,
        width: 500,
        sortable: true,
      },
      {
        key: 'lineThk',
        field: 'lineThk',
        headerName: 'Line',
        width: 100,
        sortable: true,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        width: 100,
        align: 'right',
        sortable: true,
      },
    );

    // Add community-only columns: Bookmark, Likes, Like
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
            onToggleBookmark(row as IconSetListItem),
        },
      });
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
              onToggleLike?.(row as IconSetListItem),
          },
        },
      );
    }

    // Add created date column
    baseColumns.push({
      key: 'crt',
      field: 'crt',
      headerName: 'Created',
      width: 110,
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
        width: 90,
        sortable: true,
        cellRenderer: 'RevokedCellRenderer',
      });
    }

    // Add arrow button at the end (always last)
    baseColumns.push(
      // Arrow button - always last column (not sortable)
      {
        key: 'open-button',
        minWidth: 60,
        width: 60,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Icon Set',
          onClick: (row: Record<string, unknown>) =>
            onOpenIconSet(row as IconSetListItem),
        },
      },
    );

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
