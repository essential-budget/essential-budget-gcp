import React, { useMemo } from 'react';
import { arrowForward } from 'ionicons/icons';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconSetsGridProps {
  iconSets: IconSetListItem[];
  selectedIconSet: IconSetListItem | null;
  segment: 'my' | 'community';
  onRowClick: (iconSet: IconSetListItem | null) => void;
  onRowDoubleClick: (iconSet: IconSetListItem) => void;
  onOpenIconSet: (iconSet: IconSetListItem) => void;
}

const IconSetsGrid: React.FC<IconSetsGridProps> = ({
  iconSets,
  selectedIconSet,
  segment,
  onRowClick,
  onRowDoubleClick,
  onOpenIconSet,
}) => {
  const columns: DataGridColumn[] = useMemo(() => {
    const baseColumns: DataGridColumn[] = [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 150,
        flex: 1,
      },
      {
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        minWidth: 100,
        width: 500,
      },
      {
        key: 'lineThk',
        field: 'lineThk',
        headerName: 'Line',
        width: 100,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        width: 100,
        align: 'right',
      },
    ];

    // Add like and copy count columns for community segment only
    if (segment === 'community') {
      baseColumns.push(
        {
          key: 'likeCnt',
          field: 'likeCnt',
          headerName: 'Likes',
          width: 100,
          align: 'right',
        },
        {
          key: 'cpCnt',
          field: 'cpCnt',
          headerName: 'Copies',
          width: 100,
          align: 'right',
        },
      );
    }

    // Add open button
    baseColumns.push({
      key: 'open-button',
      width: 80,
      cellRenderer: 'ButtonCellRenderer',
      cellRendererParams: {
        icon: arrowForward,
        ariaLabel: 'Open Icon Set',
        onClick: (row: Record<string, unknown>) =>
          onOpenIconSet(row as IconSetListItem),
      },
    });

    return baseColumns;
  }, [segment, onOpenIconSet]);

  return (
    <DataGrid
      columns={columns}
      rows={iconSets}
      selectedRow={selectedIconSet}
      onRowClick={(row) => onRowClick(row as IconSetListItem | null)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as IconSetListItem)}
      disableDragging
      gridId="icon-sets-grid"
    />
  );
};

export default IconSetsGrid;
