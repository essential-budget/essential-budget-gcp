import React, { useMemo } from 'react';
import { arrowForward } from 'ionicons/icons';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface IconSetsGridProps {
  iconSets: IconSetListItem[];
  selectedIconSet: IconSetListItem | null;
  onRowClick: (iconSet: IconSetListItem | null) => void;
  onRowDoubleClick: (iconSet: IconSetListItem) => void;
  onOpenIconSet: (iconSet: IconSetListItem) => void;
}

const IconSetsGrid: React.FC<IconSetsGridProps> = ({
  iconSets,
  selectedIconSet,
  onRowClick,
  onRowDoubleClick,
  onOpenIconSet,
}) => {
  const columns: DataGridColumn[] = useMemo(
    () => [
      {
        key: 'nm',
        field: 'nm',
        headerName: 'Name',
        minWidth: 100,
        flex: 1,
      },
      {
        key: 'icnStyle',
        field: 'icnStyle',
        headerName: 'Style',
        minWidth: 100,
      },
      {
        key: 'lineThk',
        field: 'lineThk',
        headerName: 'Line',
        width: 80,
      },
      {
        key: 'icnCnt',
        field: 'icnCnt',
        headerName: 'Icons',
        width: 70,
        align: 'right',
      },
      // {
      //   key: 'pub',
      //   field: 'pub',
      //   headerName: 'Published',
      //   width: 90,
      //   cellRenderer: 'PublishedCellRenderer',
      // },
      // {
      //   key: 'likeCnt',
      //   field: 'likeCnt',
      //   headerName: 'Likes',
      //   width: 70,
      //   align: 'right',
      // },
      {
        key: 'open-button',
        width: 80,
        cellRenderer: 'ButtonCellRenderer',
        cellRendererParams: {
          icon: arrowForward,
          ariaLabel: 'Open Icon Set',
          onClick: (row: Record<string, unknown>) =>
            onOpenIconSet(row as IconSetListItem),
        },
      },
    ],
    [onOpenIconSet],
  );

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
