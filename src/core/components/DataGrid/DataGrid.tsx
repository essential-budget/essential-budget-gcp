import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AgGridReact } from 'ag-grid-react';
import {
  ColDef,
  GridOptions,
  GridApi,
  ValueFormatterParams,
  ICellRendererParams,
  RowClickedEvent,
  RowDoubleClickedEvent,
  CellClassParams,
  RowClassParams,
  RowDragEndEvent,
  RowDragEnterEvent,
  IDatasource,
} from 'ag-grid-community';
import { Icon } from '@/core/components/Icon';
import { DateUtils } from '@/core/utils/DateUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { Timestamp } from 'firebase/firestore';
import 'ag-grid-community/styles/ag-grid.min.css';
// import 'ag-grid-community/styles/ag-theme-alpine.min.css';
import './DataGrid.scss';
import { OrderedEntityWithId } from '@/core/types';
import ButtonCellRenderer from './ButtonCellRenderer';
import StatusCellRenderer from '@/features/budget-tracker/planner/components/StatusCellRenderer';
import AutoPayCellRenderer from '@/features/budget-tracker/items-mgmt/components/AutoPayCellRenderer';
import PlannerAutoPayCellRenderer from '@/features/budget-tracker/planner/components/PlannerAutoPayCellRenderer';
import { useTheme } from '@/core/features/app/App';

import 'ag-grid-community/styles/ag-grid.css';

// Types and Interfaces
export interface DataGridColumn {
  key: string;
  field?: string;
  headerName?: string;
  align?: 'left' | 'center' | 'right';
  width?: number;
  minWidth?: number;
  flex?: number;
  cellClass?: string | ((params: CellClassParams) => string);
  valueFormatter?: (params: { value: any }) => string;
  cellRenderer?: string;
  cellRendererParams?: any;
  // Button column properties for simplified syntax
  buttonText?: string;
  onClick?: (data: any) => void;
}

export interface IconData {
  clr?: string;
  bg?: string;
  icn?: string;
}

export interface DataGridProps {
  columns: DataGridColumn[];
  rows?: any[];
  onReorder?: (draggedData: OrderedEntityWithId, toIndex: number) => void;
  onRowClick?: (row: Record<string, any> | null) => void;
  onRowDoubleClick?: (row: Record<string, any>) => void;
  selectedRow?: unknown;
  className?: string;
  rowHeight?: number;
  groupHeaderRenderer?: React.FC<{ data: Record<string, any> }>;
  getRowClass?: (params: RowClassParams) => string;
  disableDragging?: boolean;
  // props for infinite scrolling
  infiniteScroll?: boolean;
  datasource?: IDatasource;
  onGridReady?: (params: any) => void;
  gridId?: string; // Unique identifier for this grid instance
}

const IconCellRenderer: React.FC<ICellRendererParams> = (props) => {
  const { data } = props;
  const dragHandleRef = useRef<HTMLDivElement>(null);
  const { isDark } = useTheme();
  const disableDragging = props.context?.disableDragging || false;

  // Register drag handle after mount, but only if dragging is not disabled
  useEffect(() => {
    if (dragHandleRef.current && !data?.header && !disableDragging) {
      props.registerRowDragger?.(dragHandleRef.current, 4);
    }
  }, [props.registerRowDragger, data?.header, props, disableDragging]);

  if (!data) return null;

  // Render group header if applicable
  if (data.header && props.context?.groupHeaderRenderer) {
    const GroupHeader = props.context.groupHeaderRenderer;
    return <GroupHeader data={data} />;
  }

  // Simple icon color logic - CSS will handle hover/selection inversion
  const iconColor = data.clr ? data.clr : isDark ? 'white' : 'black';

  // Render icon cell with drag handle (if dragging is not disabled)
  return (
    <div
      className="item-cell"
      style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
    >
      {!data.header && (
        <div
          ref={dragHandleRef}
          className={`drag-handle ${disableDragging ? 'disabled' : ''} ${!data.icn ? 'default-grip' : 'custom-icon'}`}
          style={{
            cursor: disableDragging ? 'default' : 'grab',
            opacity: disableDragging ? 0.5 : 1,
          }}
        >
          <Icon
            icon={data.icn ?? 'GripHorizontal'}
            color={iconColor}
            backgroundColor={data.bg ?? 'transparent'}
            border={!!data.icn}
            useCssBorderColor={!!data.icn}
          />
        </div>
      )}
    </div>
  );
};

// Field value formatter
const fieldFormatter = (params: ValueFormatterParams) => {
  if (!params.value) return '';
  if (params.value instanceof Timestamp) {
    return DateUtils.formatTimestamp(params.value);
  }
  return params.value;
};

// Main DataGrid Component
export const DataGrid: React.FC<DataGridProps> = ({
  columns,
  rows = [],
  onReorder,
  onRowClick,
  onRowDoubleClick,
  selectedRow,
  className = '',
  rowHeight = 48,
  groupHeaderRenderer,
  getRowClass,
  disableDragging = false,
  infiniteScroll = false,
  onGridReady,
  gridId = 'default',
}) => {
  const { isDark } = useTheme();
  const [gridApi, setGridApi] = useState<GridApi | null>(null);
  const [isGridReady, setIsGridReady] = useState(false);
  const isDragging = useRef(false);
  const draggedData = useRef<OrderedEntityWithId | null>(null);
  const lastValidRowIndex = useRef<number | null>(null);
  const clickListenerCleanup = useRef<(() => void) | null>(null);

  // sync selectedRow data with the grid's selected row
  useEffect(() => {
    if (!gridApi) return;

    if (selectedRow) {
      const selectedId = (selectedRow as { id: string }).id;
      const node = gridApi.getRowNode(selectedId);
      if (node) {
        node.setSelected(true);
      }
    } else {
      gridApi.deselectAll();
    }
  }, [gridApi, selectedRow]);

  // Configure column definitions
  const columnDefs = useMemo<ColDef[]>(() => {
    // Icon column configuration
    const iconColumn: ColDef = {
      headerName: '',
      field: 'icon',
      cellRenderer: IconCellRenderer,
      // use custom logic, not this
      rowDrag: false,
      colSpan: (params) => (params.data?.header ? columns.length + 1 : 1),
      width: 48,
      minWidth: 48,
      maxWidth: 48,
      suppressSizeToFit: true,
      suppressMovable: true,
      lockPosition: true,
      suppressNavigable: true,
      cellClass: (params) => {
        const classes = [];
        if (params.data?.header) {
          classes.push('header-cell');
        } else {
          classes.push('icon-cell');
        }
        if (disableDragging) classes.push('drag-disabled');
        return classes;
      },
    };

    // Data columns configuration
    const dataColumns: ColDef[] = columns.map((col) => {
      // Check if this is a button column (has buttonText or onClick)
      const isButtonColumn = 'buttonText' in col || 'onClick' in col;

      return {
        // Use key as colId for consistent identification
        colId: col.key,
        // For button columns without field/headerName, provide defaults
        field: col.field,
        headerName: col.headerName || '',
        ...col,
        cellClass: (params) => {
          const classes = [];
          if (col.align) classes.push(`text-${col.align}`);
          // If the column has its own cellClass function, call it and merge results
          if (col.cellClass) {
            const customClasses = typeof col.cellClass === 'function' 
              ? col.cellClass(params) 
              : col.cellClass;
            if (typeof customClasses === 'string') {
              return customClasses ? `${classes.join(' ')} ${customClasses}` : classes.join(' ');
            }
          }
          return classes.join(' ');
        },
        headerClass: col.align ? `text-${col.align}` : undefined,
        cellStyle: col.align ? { textAlign: col.align } : undefined,
        suppressSizeToFit: !!col.width,
        valueFormatter: col.valueFormatter || fieldFormatter,
        flex: col.flex,
        // Auto-configure button columns using the simplified syntax
        ...(isButtonColumn && {
          cellRenderer: ButtonCellRenderer,
          cellRendererParams: {
            buttonText: (col as any).buttonText,
            onClick: (col as any).onClick,
          },
        }),
        // Support the explicit cellRenderer approach too
        ...(col.cellRenderer === 'ButtonCellRenderer' && {
          cellRenderer: ButtonCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'StatusCellRenderer' && {
          cellRenderer: StatusCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'AutoPayCellRenderer' && {
          cellRenderer: AutoPayCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'PlannerAutoPayCellRenderer' && {
          cellRenderer: PlannerAutoPayCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
      };
    });

    return [iconColumn, ...dataColumns];
  }, [columns, disableDragging]);

  // Default column configuration
  const defaultColDef = useMemo(
    () => ({
      sortable: false,
      resizable: true,
    }),
    [],
  );

  // Grid options configuration
  const gridOptions = useMemo<GridOptions>(
    () => ({
      theme: 'legacy',
      headerHeight: 48,
      rowHeight,
      rowSelection: 'single',
      suppressTouch: false,
      enableBrowserTooltips: false,
      enableCellTextSelection: false,
      animateRows: true,
      getRowId: (params) => params.data.id,
      isRowSelectable: (params) => !params.data?.header,
      getRowClass: (params) => {
        const baseClass = params.data?.header ? 'header-row' : '';
        return getRowClass ? `${baseClass} ${getRowClass(params)}` : baseClass;
      },
      suppressDragLeaveHidesColumns: true,
      rowDragManaged: !disableDragging,
      rowDragMultiRow: false,
      rowDragEntireRow: false,
      enableRangeSelection: false,
      suppressMoveWhenRowDragging: false,
      suppressRowDeselection: false,
      suppressRowVirtualisation: false,
      // Critical for resizing column headers on Android/Chrome
      suppressColumnVirtualisation: true,
      // Critical for resizing column headers on Android/Chrome
      suppressHorizontalScroll: true,
      ...(infiniteScroll
        ? {
            rowModelType: 'infinite',
            // Critical for preventing flickering at the end of data
            cacheBlockSize: 100,
            maxConcurrentDatasourceRequests: 1,
            // Add debounce to block loading to prevent rapid requests
            blockLoadDebounceMillis: 100,
            // Ensure we have enough initial row count
            infiniteInitialRowCount: 50,
            // Override default behavior when scrolling to prevent repeated calls
            suppressScrollOnNewData: true,
          }
        : {}),
      // Track when drag starts
      onRowDragLeave: disableDragging
        ? undefined
        : (event) => {
            isDragging.current = true;
            lastValidRowIndex.current = event.node.rowIndex;
          },
      // Track when drag enters a valid position
      onRowDragEnter: disableDragging
        ? undefined
        : (event: RowDragEnterEvent) => {
            isDragging.current = true;
            lastValidRowIndex.current = event.node.rowIndex;
            draggedData.current = event.node.data;
          },
      // Handle normal drag end
      onRowDragEnd: disableDragging
        ? undefined
        : (event: RowDragEndEvent) => {
            isDragging.current = false;
            const toIndex = event.node.rowIndex;
            if (draggedData.current !== null && toIndex !== null) {
              onReorder?.(draggedData.current, toIndex);
            }
            lastValidRowIndex.current = null;
            draggedData.current = null;
          },
      // Handle drag stopped (includes when mouse is released outside grid)
      onDragStopped: disableDragging
        ? undefined
        : (_) => {
            if (
              isDragging.current &&
              lastValidRowIndex.current !== null &&
              draggedData.current !== null
            ) {
              isDragging.current = false;
              onReorder?.(draggedData.current, lastValidRowIndex.current);
              lastValidRowIndex.current = null;
              draggedData.current = null;
            }
          },
      onRowClicked: (event: RowClickedEvent) => {
        if (onRowClick && !event.data.header) {
          onRowClick(event.data);
        }
      },
      onRowDoubleClicked: (event: RowDoubleClickedEvent) => {
        if (onRowDoubleClick && !event.data.header) {
          onRowDoubleClick(event.data);
        }
      },
      allowDragFromHeaderCell: (params: { column: any }) =>
        params.column.getColId() !== 'icon',
      suppressMovableColumns: false,
      onColumnMoved: (event) => {
        const state = event.api.getColumnState();
        const columnOrder = state.map((col) => col.colId);
        console.log(`[DataGrid ${gridId}] Saving column order:`, columnOrder);
        StorageUtils.saveColumnState(columnOrder, gridId).catch(console.error);
      },
      onColumnResized: (event) => {
        if (event.finished) {
          const state = event.api.getColumnState();
          console.log(`[DataGrid ${gridId}] Saving column widths:`, state.map(s => ({colId: s.colId, width: s.width})));
          StorageUtils.saveColumnWidths(state, gridId).catch(console.error);
        }
      },
      // Register components
      components: {
        buttonCellRenderer: ButtonCellRenderer,
      },
    }),
    [
      rowHeight,
      disableDragging,
      getRowClass,
      onReorder,
      onRowClick,
      onRowDoubleClick,
      infiniteScroll,
      gridId,
    ],
  );

  // Grid initialization handler
  const handleGridReady = (params: { api: GridApi }) => {
    setGridApi(params.api);

    if (onGridReady) {
      onGridReady(params);
    }

    // Setup background click detection
    const gridElement = document.querySelector(
      '.ag-root-wrapper',
    ) as HTMLElement;

    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;

      // Check for clicks on cells, rows, headers, or other grid UI elements
      const isGridElement =
        target.closest('.ag-cell') ||
        target.closest('.ag-row') ||
        target.closest('.ag-header-cell') ||
        target.closest('.ag-header-row');

      if (!isGridElement) {
        params.api.deselectAll(); // Clear AG Grid's selection
        params.api.refreshCells(); // Refresh the grid cells
        if (onRowClick) {
          onRowClick(null);
        }
      }
    };

    if (gridElement) {
      gridElement.addEventListener('click', handleClick);

      // Store cleanup function
      clickListenerCleanup.current = () => {
        gridElement.removeEventListener('click', handleClick);
      };
    }

    const loadColumnState = async () => {
      const savedColumnOrder = await StorageUtils.getColumnState(gridId);
      const savedWidths = await StorageUtils.getColumnWidths(gridId);
      
      console.log(`[DataGrid ${gridId}] Loading saved column order:`, savedColumnOrder);
      console.log(`[DataGrid ${gridId}] Loading saved widths:`, savedWidths);
      
      if (savedColumnOrder) {
        const currentState = params.api.getColumnState();
        console.log(`[DataGrid ${gridId}] Current columns:`, currentState.map(c => c.colId));
        
        const validColumnOrder = savedColumnOrder.filter((colId) =>
          currentState.some((col) => col.colId === colId),
        );
        const orderedState = validColumnOrder
          .map((colId) => {
            const col = currentState.find((col) => col.colId === colId);
            if (col && savedWidths && savedWidths[colId]) {
              return { ...col, width: savedWidths[colId] };
            }
            return col;
          })
          .filter((col): col is NonNullable<typeof col> => col !== undefined);
        const newColumns = currentState.filter(
          (col) => !validColumnOrder.includes(col.colId),
        );

        console.log(`[DataGrid ${gridId}] Applying column state with order`);
        params.api.applyColumnState({
          state: [...orderedState, ...newColumns],
          applyOrder: true,
        });
      } else if (savedWidths) {
        // Apply saved widths even if no column order is saved
        const currentState = params.api.getColumnState();
        const stateWithWidths = currentState.map((col) => {
          if (savedWidths[col.colId]) {
            return { ...col, width: savedWidths[col.colId] };
          }
          return col;
        });
        console.log(`[DataGrid ${gridId}] Applying column widths only`);
        params.api.applyColumnState({
          state: stateWithWidths,
          applyOrder: false,
        });
      } else {
        // Only size columns to fit if we don't have saved widths
        console.log(`[DataGrid ${gridId}] No saved state, sizing columns to fit`);
        params.api.sizeColumnsToFit();
      }
      setIsGridReady(true);
    };

    loadColumnState().catch(console.error);
  };

  // Theme change cell refresh
  useEffect(() => {
    if (gridApi) {
      gridApi.refreshCells({ force: true });
    }
  }, [isDark, gridApi]);

  // Preserve column state when rows change
  useEffect(() => {
    if (gridApi && isGridReady && rows) {
      // Save current column state before updating
      const currentState = gridApi.getColumnState();
      
      // AG Grid will automatically update rows via the rowData prop
      // We just need to restore the column state after render
      setTimeout(() => {
        gridApi.applyColumnState({
          state: currentState,
          applyOrder: true,
        });
      }, 0);
    }
  }, [rows, gridApi, isGridReady]);

  // Apply column definitions when they change and restore saved state
  useEffect(() => {
    if (gridApi && isGridReady && columnDefs) {
      console.log(`[DataGrid ${gridId}] Column definitions changed, setting new columnDefs`);
      gridApi.setGridOption('columnDefs', columnDefs);
      
      // Restore saved column state after setting new columns
      setTimeout(async () => {
        const savedColumnOrder = await StorageUtils.getColumnState(gridId);
        const savedWidths = await StorageUtils.getColumnWidths(gridId);
        
        console.log(`[DataGrid ${gridId}] In columnDefs effect - saved order:`, savedColumnOrder);
        console.log(`[DataGrid ${gridId}] In columnDefs effect - saved widths:`, savedWidths);
        
        if (savedColumnOrder || savedWidths) {
          const currentState = gridApi.getColumnState();
          console.log(`[DataGrid ${gridId}] Current state after new columnDefs:`, currentState.map(c => ({colId: c.colId, width: c.width})));
          
          // Build the restored state with saved widths
          const stateWithWidths = currentState.map(col => {
            if (savedWidths && savedWidths[col.colId]) {
              return { ...col, width: savedWidths[col.colId] };
            }
            return col;
          });
          
          // Apply saved column order if available
          if (savedColumnOrder) {
            const orderedState: any[] = [];
            // First add columns in their saved order
            savedColumnOrder.forEach(colId => {
              const col = stateWithWidths.find(c => c.colId === colId);
              if (col) {
                orderedState.push(col);
              }
            });
            
            // Then add any new columns that weren't in the saved order
            stateWithWidths.forEach(col => {
              if (!orderedState.find(c => c.colId === col.colId)) {
                orderedState.push(col);
              }
            });
            
            console.log(`[DataGrid ${gridId}] Applying restored state with order:`, orderedState.map(c => ({colId: c.colId, width: c.width})));
            gridApi.applyColumnState({
              state: orderedState,
              applyOrder: true,
            });
          } else {
            // Just apply widths without changing order
            console.log(`[DataGrid ${gridId}] Applying widths only`);
            gridApi.applyColumnState({
              state: stateWithWidths,
              applyOrder: false,
            });
          }
        }
      }, 0);
    }
  }, [columnDefs, gridApi, isGridReady, gridId]);

  // Window resize handler - removed as it was overriding saved column widths
  // Users can manually resize columns if needed after window resize

  // Cleanup click listener
  useEffect(() => {
    return () => {
      if (clickListenerCleanup.current) {
        clickListenerCleanup.current();
      }
    };
  }, []);

  // Grid style configuration
  const gridStyle = {
    height: '100%',
    width: '100%',
    opacity: isGridReady ? 1 : 0,
    transition: 'opacity 0.5s ease-in',
  };

  return (
    <div
      className={`custom-grid-theme ${isDark ? 'dark-theme' : 'light-theme'} ${className}`}
      style={gridStyle}
    >
      <AgGridReact
        {...(!infiniteScroll ? { rowData: rows } : {})}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        gridOptions={gridOptions}
        onGridReady={handleGridReady}
        animateRows={true}
        rowSelection="single"
        onSelectionChanged={(event) => {
          const selectedRows = event.api.getSelectedRows();
          if (onRowClick) {
            // Pass the first selected row or null
            onRowClick(selectedRows.length > 0 ? selectedRows[0] : null);
          }
        }}
        context={{
          groupHeaderRenderer,
          disableDragging,
        }}
      />
    </div>
  );
};
