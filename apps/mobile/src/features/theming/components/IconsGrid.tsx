import React, { useMemo, useRef, useEffect, useState } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getFontScale } from '@/core/utils/FontScaleUtils';
import type { IconRowData } from '../utils/icon-row-utils';

interface IconsGridProps {
  icons: IconRowData[];
  selectedIcon: IconRowData | null;
  selectedKeys: Set<string>;
  readOnly?: boolean;
  /** Whether to show the Default column (only when icon set has useDef enabled) */
  showDefaultColumn?: boolean;
  onRowClick: (icon: IconRowData) => void;
  onRowDoubleClick: (icon: IconRowData) => void;
  onToggleSelect: (key: string, checked: boolean) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onSettingsReady?: (openSettings: () => void) => void;
}

const IconsGrid: React.FC<IconsGridProps> = ({
  icons,
  selectedIcon,
  selectedKeys,
  readOnly,
  showDefaultColumn = true,
  onRowClick,
  onRowDoubleClick,
  onToggleSelect,
  onSelectAll,
  onDeselectAll,
  onSettingsReady,
}) => {
  // Subscribe to font size changes to trigger re-renders
  const { fontSize: _fontSize } = useFontSize();

  // Use refs for dynamic values to keep column definitions stable
  // This prevents AG Grid from recreating columns on every state change
  const selectedKeysRef = useRef(selectedKeys);
  const onToggleSelectRef = useRef(onToggleSelect);
  const onSelectAllRef = useRef(onSelectAll);
  const onDeselectAllRef = useRef(onDeselectAll);

  // Keep refs up to date
  selectedKeysRef.current = selectedKeys;
  onToggleSelectRef.current = onToggleSelect;
  onSelectAllRef.current = onSelectAll;
  onDeselectAllRef.current = onDeselectAll;

  // Track refresh trigger to force cell re-renders when selectedKeys or readOnly change
  // Using a counter that increments on any change
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  useEffect(() => {
    setRefreshTrigger((prev) => prev + 1);
  }, [selectedKeys, readOnly]);

  // Calculate scaled checkbox width based on font size (50px at scale 1.0)
  const scaledCheckboxWidth = Math.round(50 * getFontScale());

  const columns: DataGridColumn[] = useMemo(
    () => {
      const cols: DataGridColumn[] = [
        // Only show checkbox column when not read-only (editable icon sets)
        ...(!readOnly
          ? [
              {
                key: 'checkbox',
                headerName: '',
                width: scaledCheckboxWidth,
                sortable: false,
                lockPosition: true,
                suppressMovable: true,
                headerComponent: 'CheckboxHeaderRenderer',
                headerComponentParams: {
                  selectedCount: selectedKeysRef.current.size,
                  totalCount: icons.length,
                  onSelectAll: () => onSelectAllRef.current(),
                  onDeselectAll: () => onDeselectAllRef.current(),
                },
                cellRenderer: 'CheckboxCellRenderer',
                cellRendererParams: {
                  onCheckChange: (data: IconRowData, checked: boolean) =>
                    onToggleSelectRef.current(data.key, checked),
                  isChecked: (data: IconRowData) =>
                    selectedKeysRef.current.has(data.key),
                },
                align: 'center' as const,
              },
            ]
          : []),
        // Only show Default column when icon set uses defaults
        ...(showDefaultColumn
          ? [
              {
                key: 'lucideIcon',
                field: 'key',
                headerName: 'Default',
                flex: 1,
                sortable: false,
                cellRenderer: 'LucideIconCellRenderer',
                cellRendererParams: {
                  iconField: 'lucideIcon',
                  useDefaultOnly: true, // Always show Lucide icon, not custom
                },
                align: 'center' as const,
              },
            ]
          : []),
        {
          key: 'svg',
          field: 'svg',
          headerName: 'Icon',
          flex: 1,
          sortable: true,
          cellRenderer: 'SvgPreviewCellRenderer',
          cellRendererParams: {
            svgField: 'svg',
            size: '1.875rem',
          },
          align: 'center' as const,
          comparator: (
            _valueA: string | null,
            _valueB: string | null,
            nodeA,
            nodeB,
          ) => {
            const hasA = nodeA.data?.svg ? 1 : 0;
            const hasB = nodeB.data?.svg ? 1 : 0;
            if (hasA !== hasB) return hasB - hasA;
            const keyA = nodeA.data?.key || '';
            const keyB = nodeB.data?.key || '';
            return keyA.localeCompare(keyB);
          },
        },
        {
          key: 'nm',
          field: 'nm',
          headerName: 'Name',
          flex: 3,
          sortable: true,
          sort: 'asc',
        },
        {
          key: 'category',
          field: 'category',
          headerName: 'Category',
          flex: 2,
          sortable: true,
        },
        {
          key: 'desc',
          field: 'desc',
          headerName: 'Description',
          flex: 5,
          sortable: true,
        },
        {
          key: 'txtModAt',
          field: 'txtModAt',
          headerName: 'Text Moderated',
          flex: 1.5,
          sortable: true,
          cellRenderer: 'DateTimeCellRenderer',
          cellRendererParams: {
            format: 'short',
          },
          align: 'right' as const,
        },
        {
          key: 'modAt',
          field: 'modAt',
          headerName: 'Image Moderated',
          flex: 1.5,
          sortable: true,
          cellRenderer: 'DateTimeCellRenderer',
          cellRendererParams: {
            format: 'short',
          },
          align: 'right' as const,
        },
      ];

      return cols;
    },
    [
      readOnly,
      showDefaultColumn,
      scaledCheckboxWidth,
      icons.length,
      selectedKeys.size,
    ], // Rebuild columns when selection or size changes
  );

  return (
    <DataGrid
      columns={columns}
      rows={icons}
      selectedRow={selectedIcon}
      onRowClick={(row) => onRowClick(row as IconRowData)}
      onRowDoubleClick={(row) => onRowDoubleClick(row as IconRowData)}
      disableDragging
      gridId="icons"
      refreshTrigger={refreshTrigger}
      onSettingsReady={onSettingsReady}
    />
  );
};

export default IconsGrid;
