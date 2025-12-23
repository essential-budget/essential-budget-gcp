import React, { useMemo, useRef, useEffect, useState } from 'react';
import { DataGrid, DataGridColumn } from '@/core/components/DataGrid';
import type { IconRowData } from '../utils/icon-row-utils';

interface IconsGridProps {
  icons: IconRowData[];
  selectedIcon: IconRowData | null;
  selectedKeys: Set<string>;
  generatingKeys: Set<string>;
  readOnly?: boolean;
  onRowClick: (icon: IconRowData) => void;
  onRowDoubleClick: (icon: IconRowData) => void;
  onToggleSelect: (key: string, checked: boolean) => void;
  onGenerateIcon: (icon: IconRowData) => void;
  onSettingsReady?: (openSettings: () => void) => void;
}

const IconsGrid: React.FC<IconsGridProps> = ({
  icons,
  selectedIcon,
  selectedKeys,
  generatingKeys,
  readOnly,
  onRowClick,
  onRowDoubleClick,
  onToggleSelect,
  onGenerateIcon,
  onSettingsReady,
}) => {
  // Use refs for dynamic values to keep column definitions stable
  // This prevents AG Grid from recreating columns on every state change
  const selectedKeysRef = useRef(selectedKeys);
  const generatingKeysRef = useRef(generatingKeys);
  const readOnlyRef = useRef(readOnly);
  const onToggleSelectRef = useRef(onToggleSelect);
  const onGenerateIconRef = useRef(onGenerateIcon);

  // Keep refs up to date
  selectedKeysRef.current = selectedKeys;
  generatingKeysRef.current = generatingKeys;
  readOnlyRef.current = readOnly;
  onToggleSelectRef.current = onToggleSelect;
  onGenerateIconRef.current = onGenerateIcon;

  // Track refresh trigger to force cell re-renders when selectedKeys, generatingKeys, or readOnly change
  // Using a counter that increments on any change
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  useEffect(() => {
    setRefreshTrigger((prev) => prev + 1);
  }, [selectedKeys, generatingKeys, readOnly]);

  const columns: DataGridColumn[] = useMemo(
    () => {
      const cols: DataGridColumn[] = [
        // Only show checkbox column when not read-only (editable icon sets)
        ...(!readOnly
          ? [
              {
                key: 'checkbox',
                headerName: '',
                width: 50,
                sortable: false,
                cellRenderer: 'CheckboxCellRenderer',
                cellRendererParams: {
                  onCheckChange: (data: IconRowData, checked: boolean) =>
                    onToggleSelectRef.current(data.key, checked),
                  isChecked: (data: IconRowData) =>
                    selectedKeysRef.current.has(data.key),
                },
              },
            ]
          : []),
        {
          key: 'lucideIcon',
          field: 'key',
          headerName: 'Default',
          minWidth: 100,
          width: 100,
          sortable: false,
          cellRenderer: 'LucideIconCellRenderer',
          cellRendererParams: {
            iconField: 'lucideIcon',
            useDefaultOnly: true, // Always show Lucide icon, not custom
          },
        },
        {
          key: 'svg',
          field: 'svg',
          headerName: 'Custom',
          minWidth: 100,
          width: 100,
          sortable: true,
          cellRenderer: 'SvgPreviewCellRenderer',
          cellRendererParams: {
            svgField: 'svg',
            size: '1.875rem',
          },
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
          minWidth: 50,
          width: 200,
          sortable: true,
          sort: 'asc',
        },
        {
          key: 'category',
          field: 'category',
          headerName: 'Category',
          minWidth: 50,
          width: 200,
          sortable: true,
        },
        {
          key: 'desc',
          field: 'desc',
          headerName: 'Description',
          minWidth: 50,
          sortable: true,
          flex: 1,
        },
        {
          key: 'txtModAt',
          field: 'txtModAt',
          headerName: 'Text Moderated',
          minWidth: 50,
          width: 160,
          sortable: true,
          cellRenderer: 'DateTimeCellRenderer',
          cellRendererParams: {
            format: 'short',
          },
        },
        {
          key: 'modAt',
          field: 'modAt',
          headerName: 'Image Moderated',
          minWidth: 50,
          width: 160,
          sortable: true,
          cellRenderer: 'DateTimeCellRenderer',
          cellRendererParams: {
            format: 'short',
          },
        },
        // Only show generate column when not read-only
        ...(!readOnly
          ? [
              {
                key: 'generate',
                headerName: '',
                minWidth: 50,
                width: 50,
                sortable: false,
                cellRenderer: 'ButtonCellRenderer',
                cellRendererParams: {
                  iconSrc: '/ai-wand.svg',
                  ariaLabel: 'Generate icon',
                  onClick: (data: IconRowData) =>
                    onGenerateIconRef.current(data),
                  isLoading: (data: IconRowData) =>
                    generatingKeysRef.current.has(data.key),
                },
              },
            ]
          : []),
      ];

      return cols;
    },
    [readOnly], // Rebuild columns when readOnly changes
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
