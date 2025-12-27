import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  memo,
} from 'react';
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
} from 'ag-grid-community';
import { IonIcon } from '@ionic/react';
import { pinOutline } from 'ionicons/icons';
import { BudgetIcon } from '@/core/components/BudgetIcon';
import { GripHorizontal } from 'lucide-react';
import {
  DateUtils,
  ensureIconContrast,
  getDefaultIconColor,
} from '@my-eb-app/shared';
import { columnStateService, GridSizingMode } from '@/core/services/ColumnStateService';
import { GridSettingsDialog, ColumnVisibility } from './GridSettingsDialog';
import 'ag-grid-community/styles/ag-grid.min.css';
// import 'ag-grid-community/styles/ag-theme-alpine.min.css';
import './DataGrid.scss';
import { OrderedEntityWithId } from '@/core/types';
import ButtonCellRenderer from './ButtonCellRenderer';
import CheckboxCellRenderer from './CheckboxCellRenderer';
import LucideIconCellRenderer from './LucideIconCellRenderer';
import SvgPreviewCellRenderer from './SvgPreviewCellRenderer';
import EditableTextCellRenderer from './EditableTextCellRenderer';
import DateTimeCellRenderer from './DateTimeCellRenderer';
import StatusCellRenderer from '@/features/budget-tracker/planner/components/StatusCellRenderer';
import AutoPayCellRenderer from '@/features/budget-tracker/items-mgmt/components/AutoPayCellRenderer';
import TrackingCellRenderer from '@/features/budget-tracker/items-mgmt/components/TrackingCellRenderer';
import PlannerAutoPayCellRenderer from '@/features/budget-tracker/planner/components/PlannerAutoPayCellRenderer';
import NameWithBadgeCellRenderer from '@/features/budget-tracker/planner/components/NameWithBadgeCellRenderer';
import HistoryNameWithBadgeCellRenderer from '@/features/budget-tracker/history/components/HistoryNameWithBadgeCellRenderer';
import HistoryIconCellRenderer from '@/features/budget-tracker/history/components/HistoryIconCellRenderer';
import DueDateCellRenderer from '@/features/budget-tracker/planner/components/DueDateCellRenderer';
import ShareIconCellRenderer from '@/features/budget-tracker/budgets-mgmt/components/ShareIconCellRenderer';
import AmountCellRenderer from '@/features/budget-tracker/planner/components/AmountCellRenderer';
import ProfileActionsCellRenderer from '@/features/theming/components/ProfileActionsCellRenderer';
import PublishedCellRenderer from '@/features/theming/components/PublishedCellRenderer';
import AICellRenderer from '@/features/theming/components/AICellRenderer';
import RevokedCellRenderer from '@/features/theming/components/RevokedCellRenderer';
import StarCellRenderer from '@/features/theming/components/StarCellRenderer';
import LikedCellRenderer from '@/features/theming/components/LikedCellRenderer';
import CommunityActionsCellRenderer from '@/features/theming/components/CommunityActionsCellRenderer';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { useApp } from '@/core/features/app/contexts/AppContext';

import 'ag-grid-community/styles/ag-grid.css';

// Custom header component for account balance columns (two-line header)
interface AccountBalanceHeaderProps {
  displayName: string;
  accountId?: string;
  onAccountDoubleClick?: (accountId: string) => void;
}

const AccountBalanceHeader: React.FC<AccountBalanceHeaderProps> = ({
  displayName,
  accountId,
  onAccountDoubleClick,
}) => {
  const [name, balance] = displayName.split('\n');

  const handleClick = () => {
    if (accountId && onAccountDoubleClick) {
      onAccountDoubleClick(accountId);
    }
  };

  return (
    <div className="account-balance-header-content">
      <div className="account-name">{name}</div>
      <div className="account-balance" onClick={handleClick}>
        {balance}
      </div>
    </div>
  );
};

// Custom header component for pinned Actions column (shows pin icon)
interface PinnedActionsHeaderProps {
  displayName: string;
}

const PinnedActionsHeader: React.FC<PinnedActionsHeaderProps> = ({
  displayName,
}) => {
  return (
    <div className="pinned-actions-header">
      <IonIcon icon={pinOutline} className="pin-icon" />
      <span>{displayName}</span>
    </div>
  );
};

/**
 * Calculates scaled pixel value based on current font size setting.
 * Converts rem to pixels using current font scale.
 */
function getScaledPixels(remValue: number): number {
  const cssValue =
    getComputedStyle(document.documentElement).getPropertyValue(
      '--user-font-scale',
    ) || '16px';
  const userFontScale = parseFloat(cssValue);
  return remValue * userFontScale;
}

// Types and Interfaces
export interface DataGridColumn {
  key: string;
  field?: string;
  headerName?: string;
  align?: 'left' | 'center' | 'right';
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  flex?: number;
  cellClass?: string | ((params: CellClassParams) => string);
  headerClass?: string;
  headerComponent?: string;
  headerComponentParams?: Record<string, unknown>;
  valueFormatter?: (params: { value: any; data?: any }) => string;
  cellRenderer?: string;
  cellRendererParams?: any;
  // Button column properties for simplified syntax
  buttonText?: string;
  onClick?: (data: any) => void;
  // Sorting options
  sort?: 'asc' | 'desc';
  sortable?: boolean;
  comparator?: (
    valueA: any,
    valueB: any,
    nodeA: any,
    nodeB: any,
    isDescending: boolean,
  ) => number;
}

export interface IconData {
  clr?: string;
  bg?: string;
  icn?: string;
}

export interface SortChangedEvent {
  columnKey: string;
  direction: 'asc' | 'desc' | null;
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
  onGridReady?: (params: any) => void;
  gridId?: string; // Unique identifier for this grid instance
  scrollToSelection?: boolean; // Explicitly scroll to selected row (e.g., when switching from calendar view)
  'data-testid'?: string; // For E2E testing
  refreshTrigger?: number; // Increment to force cell refresh (for cell renderers that read external state)
  /** When true, disables client-side sorting - calls onSortChanged instead */
  serverSorted?: boolean;
  /** Called when sort changes (for server-side sorting). Only used when serverSorted is true. */
  onSortChanged?: (event: SortChangedEvent) => void;
  /** When false, prevents dragging rows across header row boundaries (default: true) */
  allowCrossHeaderDrag?: boolean;
  /** Called when settings dialog opener is ready. Parent can use this to add a settings button. */
  onSettingsReady?: (openSettings: () => void) => void;
}

const IconCellRenderer: React.FC<ICellRendererParams> = memo((props) => {
  const { data, node } = props;
  const dragHandleRef = useRef<HTMLDivElement>(null);
  const { isDark, customTheme } = useTheme();
  const disableDragging = props.context?.disableDragging || false;

  // Get background color from theme for contrast calculation
  const backgroundColor = useMemo(() => {
    const variant = isDark
      ? customTheme?.themeData?.dark
      : customTheme?.themeData?.light;
    return variant?.colors?.background ?? (isDark ? '#1F1F1F' : '#FFFFFF');
  }, [isDark, customTheme?.themeData]);

  // Ensure icon color has sufficient contrast against background
  const iconColor = useMemo(() => {
    if (data?.clr) {
      return ensureIconContrast(data.clr, backgroundColor);
    }
    return getDefaultIconColor(backgroundColor);
  }, [data?.clr, backgroundColor]);

  // Register drag handle after mount, but only if dragging is not disabled
  useEffect(() => {
    if (dragHandleRef.current && !data?.header && !disableDragging) {
      props.registerRowDragger?.(dragHandleRef.current, 4);
    }
  }, [props.registerRowDragger, data?.header, props, disableDragging]);

  // Select row immediately when starting to drag
  const handleMouseDown = () => {
    if (!disableDragging && node && !node.isSelected()) {
      node.setSelected(true);
    }
  };

  if (!data) return null;

  // Render group header if applicable
  if (data.header && props.context?.groupHeaderRenderer) {
    const GroupHeader = props.context.groupHeaderRenderer;
    return <GroupHeader data={data} />;
  }

  // Render icon cell with drag handle (if dragging is not disabled)
  return (
    <div
      className="item-cell"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        position: 'relative',
      }}
    >
      {!data.header && (
        <>
          {/* Show green dot for income items */}
          {data.item?.category?.typ === 'I' && (
            <div
              style={{
                position: 'absolute',
                left: '5px',
                top: '50%',
                transform: 'translateY(-50%)',
                width: '8px',
                height: '8px',
                borderRadius: '50%',
                backgroundColor: 'var(--ion-color-success)',
                zIndex: 1,
              }}
            />
          )}
          <div
            ref={dragHandleRef}
            className={`drag-handle ${disableDragging ? 'disabled' : ''} ${!data.icn ? 'default-grip' : 'custom-icon'}`}
            style={{
              cursor: disableDragging ? 'default' : 'grab',
              opacity: disableDragging ? 0.5 : 1,
            }}
            onMouseDown={handleMouseDown}
          >
            {data.icn ? (
              <BudgetIcon icon={data.icn} color={iconColor} />
            ) : (
              <GripHorizontal
                style={{ color: iconColor, width: '1.2rem', height: '1.2rem' }}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
});

// Main DataGrid Component
export const DataGrid: React.FC<DataGridProps> = ({
  columns,
  rows = [],
  onReorder,
  onRowClick,
  onRowDoubleClick,
  selectedRow,
  className = '',
  rowHeight,
  groupHeaderRenderer,
  getRowClass,
  disableDragging = false,
  onGridReady,
  gridId = 'default',
  scrollToSelection = false,
  'data-testid': dataTestId,
  refreshTrigger,
  serverSorted = false,
  onSortChanged,
  allowCrossHeaderDrag = true,
  onSettingsReady,
}) => {
  const { isDark } = useTheme();
  const { fontSize } = useFontSize();
  const { dateFormat } = useDateFormatContext();
  const { isMobile } = useApp();
  const [gridApi, setGridApi] = useState<GridApi | null>(null);
  const [isGridReady, setIsGridReady] = useState(false);
  const [sizingMode, setSizingMode] = useState<GridSizingMode>('flex');
  const [isSettingsDialogOpen, setIsSettingsDialogOpen] = useState(false);
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibility[]>([]);
  const [isDraggingState, setIsDraggingState] = useState(false);
  const [freezeActionsColumn, setFreezeActionsColumn] = useState(false);

  // Detect if there's an Actions column in the grid
  const hasActionsColumn = useMemo(() => {
    return columns.some(col =>
      col.key.toLowerCase().includes('action') ||
      col.headerName?.toLowerCase() === 'actions'
    );
  }, [columns]);
  const isDragging = useRef(false);
  const draggedData = useRef<OrderedEntityWithId | null>(null);
  const lastValidRowIndex = useRef<number | null>(null);
  const originalRowIndex = useRef<number | null>(null);
  const clickListenerCleanup = useRef<(() => void) | null>(null);
  const prevFontSize = useRef<number>(fontSize);

  // Calculate scaled row height based on font size (3rem = 48px at 100%)
  const scaledRowHeight = rowHeight ?? getScaledPixels(3);
  const scaledIconWidth = getScaledPixels(4.5);

  // Field value formatter that uses the user's date format preference
  const fieldFormatter = useCallback(
    (params: ValueFormatterParams) => {
      if (!params.value) return '';
      if (params.value instanceof Date) {
        return DateUtils.formatDate(params.value, dateFormat);
      }
      return params.value;
    },
    [dateFormat],
  );

  const MIN_COLUMN_WIDTH = 60;
  const AUTO_SIZE_PADDING = 24; // Extra padding for header/cell margins not captured by autoSize
  const BASE_FROZEN_ACTIONS_WIDTH = 100; // Base width for frozen Actions column (at default font size)

  // Helper to find the actions column ID
  const findActionsColId = useCallback(() => {
    return columns.find(col =>
      col.key.toLowerCase().includes('action') ||
      col.headerName?.toLowerCase() === 'actions'
    )?.key;
  }, [columns]);

  // Calculate scaled width for frozen actions column based on font size
  // fontSize from useFontSize() is already a scale factor (0.75-2.0, default 1.0)
  const getFrozenActionsWidth = useCallback(() => {
    return Math.round(BASE_FROZEN_ACTIONS_WIDTH * fontSize);
  }, [fontSize]);

  // Apply frozen/unfrozen state to actions column (single source of truth for this logic)
  const applyActionsColumnState = useCallback((api: GridApi, freeze: boolean, currentSizingMode: GridSizingMode) => {
    const actionsColId = findActionsColId();
    console.log('[DataGrid] applyActionsColumnState:', { actionsColId, freeze, currentSizingMode });
    if (actionsColId) {
      const frozenWidth = getFrozenActionsWidth();
      console.log('[DataGrid] frozenWidth:', frozenWidth);
      if (freeze) {
        // Get current state before changes
        const beforeState = api.getColumnState().find(c => c.colId === actionsColId);
        console.log('[DataGrid] Before state:', beforeState);

        // First clear flex, then set pinned and width
        api.applyColumnState({
          state: [{
            colId: actionsColId,
            flex: null,
          }],
        });
        // Then apply pinned state and explicit width
        api.applyColumnState({
          state: [{
            colId: actionsColId,
            pinned: 'right',
            width: frozenWidth,
          }],
        });

        // Get state after changes
        const afterState = api.getColumnState().find(c => c.colId === actionsColId);
        console.log('[DataGrid] After state:', afterState);
      } else {
        // Unfreezing - remove pinned, restore flex if in flex mode
        api.applyColumnState({
          state: [{
            colId: actionsColId,
            pinned: null,
            flex: currentSizingMode === 'flex' ? 1 : undefined,
          }],
        });
      }
    }
  }, [findActionsColId, getFrozenActionsWidth]);

  // Update column visibility state from grid API
  const updateColumnVisibilityState = useCallback((api: GridApi) => {
    const colState = api.getColumnState();
    if (!colState) return; // Grid not ready yet
    // Filter out icon/drag columns - these should always be visible and first
    const hiddenColIds = ['icon', 'icn', 'drag-handle'];
    const visibility: ColumnVisibility[] = colState
      .filter(col => !hiddenColIds.includes(col.colId ?? ''))
      .map(col => {
        // Get header name from grid's column definition (handles dynamic columns)
        const gridCol = api.getColumn(col.colId ?? '');
        const headerName = gridCol?.getColDef()?.headerName;
        // For account balance columns with two-line headers, extract just the account name
        const displayName = headerName?.includes('\n')
          ? headerName.split('\n')[0]
          : headerName || col.colId || '';
        return {
          colId: col.colId ?? '',
          headerName: displayName,
          visible: !col.hide,
        };
      });
    setColumnVisibility(visibility);
  }, []);

  // Auto-size all columns to fit content
  const handleAutoSizeColumns = useCallback((api: GridApi) => {
    api.autoSizeAllColumns();

    // Enforce minimum widths, add padding buffer, and remove flex to preserve auto-sized widths
    // (flex would override width if both are present)
    const colState = api.getColumnState();
    const adjustedState = colState.map(col => {
      const { flex: _flex, ...restOfCol } = col;
      // Skip icon column - it has fixed width
      if (col.colId === 'icon' || col.colId === 'icn') {
        return restOfCol;
      }
      // Add padding buffer and enforce minimum width
      const adjustedWidth = col.width
        ? Math.max(col.width + AUTO_SIZE_PADDING, MIN_COLUMN_WIDTH)
        : col.width;
      return {
        ...restOfCol,
        width: adjustedWidth,
      };
    });
    api.applyColumnState({ state: adjustedState });
  }, []);

  // Handle sizing mode change from dialog
  const handleSizingModeChange = useCallback((mode: GridSizingMode) => {
    if (!gridApi) return;

    setSizingMode(mode);

    if (mode === 'autoSize') {
      handleAutoSizeColumns(gridApi);
      columnStateService.setAutoSizedOnce(gridId, true);
    } else {
      gridApi.sizeColumnsToFit();

      // Ensure pinned columns don't get flex when switching to flex mode
      if (freezeActionsColumn) {
        applyActionsColumnState(gridApi, true, mode);
      }
    }

    columnStateService.setSizingMode(gridId, mode, gridApi);
  }, [gridApi, gridId, handleAutoSizeColumns, freezeActionsColumn, applyActionsColumnState]);

  // Handle re-auto-size button click
  const handleReAutoSize = useCallback(() => {
    if (!gridApi) return;
    handleAutoSizeColumns(gridApi);
    columnStateService.saveColumnState(gridId, gridApi);
  }, [gridApi, gridId, handleAutoSizeColumns]);

  // Handle reset to defaults
  const handleResetToDefaults = useCallback(async () => {
    if (!gridApi) return;

    await columnStateService.clearColumnState(gridId);
    gridApi.resetColumnState();

    const defaultMode = isMobile ? 'autoSize' : 'flex';
    const defaultFreezeActions = isMobile && hasActionsColumn;

    setSizingMode(defaultMode);
    setFreezeActionsColumn(defaultFreezeActions);

    if (defaultMode === 'autoSize') {
      handleAutoSizeColumns(gridApi);
      columnStateService.setAutoSizedOnce(gridId, true);
      if (defaultFreezeActions) {
        applyActionsColumnState(gridApi, true, defaultMode);
      }
    } else {
      gridApi.sizeColumnsToFit();
    }

    columnStateService.setSizingMode(gridId, defaultMode, gridApi);
    updateColumnVisibilityState(gridApi);
  }, [gridApi, gridId, isMobile, hasActionsColumn, handleAutoSizeColumns, updateColumnVisibilityState, applyActionsColumnState]);

  // Handle column visibility change
  const handleColumnVisibilityChange = useCallback((colId: string, visible: boolean) => {
    if (!gridApi) return;
    gridApi.setColumnsVisible([colId], visible);
    updateColumnVisibilityState(gridApi);
  }, [gridApi, updateColumnVisibilityState]);

  // Handle freeze actions column toggle
  const handleFreezeActionsColumnChange = useCallback((freeze: boolean) => {
    if (!gridApi) return;
    setFreezeActionsColumn(freeze);
    applyActionsColumnState(gridApi, freeze, sizingMode);
    // Delay save to ensure AG Grid has processed the state change
    setTimeout(() => {
      columnStateService.setFreezeActionsColumn(gridId, freeze, gridApi);
    }, 50);
  }, [gridApi, gridId, sizingMode, applyActionsColumnState]);

  // Handle column reorder from settings dialog
  const handleColumnReorder = useCallback((fromIndex: number, toIndex: number) => {
    if (!gridApi) return;

    // Compute new order from current state
    const newOrder = [...columnVisibility];
    const [moved] = newOrder.splice(fromIndex, 1);
    newOrder.splice(toIndex, 0, moved);

    // Update React state first
    setColumnVisibility(newOrder);

    // Then apply to grid (outside setState to avoid side effects during render)
    const fullState = gridApi.getColumnState();
    // Find icon column (could be 'icon' or 'icn' depending on grid)
    const iconCol = fullState.find(c => c.colId === 'icon' || c.colId === 'icn');

    // Create ordered state based on new visibility order
    const newState = newOrder.map(col => {
      const existing = fullState.find(c => c.colId === col.colId);
      return existing || { colId: col.colId };
    });

    // Apply with icon column first if it exists (icon always stays first)
    const finalState = iconCol ? [iconCol, ...newState] : newState;
    gridApi.applyColumnState({ state: finalState, applyOrder: true });

    // Save after applying
    columnStateService.saveColumnState(gridId, gridApi);
  }, [gridApi, gridId, columnVisibility]);

  // Handle first data rendered - auto-size on mobile first load
  const handleFirstDataRendered = useCallback(() => {
    if (!gridApi) return;

    const shouldAutoSize =
      sizingMode === 'autoSize' &&
      !columnStateService.getAutoSizedOnce(gridId);

    if (shouldAutoSize) {
      setTimeout(() => {
        handleAutoSizeColumns(gridApi);
        columnStateService.setAutoSizedOnce(gridId, true);
        columnStateService.saveColumnState(gridId, gridApi);
      }, 100);
    }
  }, [gridApi, gridId, sizingMode, handleAutoSizeColumns]);

  // sync selectedRow data with the grid's selected row
  useEffect(() => {
    if (!gridApi) return;

    if (selectedRow) {
      const selectedId = (selectedRow as { id: string }).id;
      const node = gridApi.getRowNode(selectedId);
      if (node) {
        node.setSelected(true);
        // Only scroll to the selected row when explicitly requested (e.g., switching from calendar view)
        if (scrollToSelection) {
          gridApi.ensureNodeVisible(node, 'middle');
        }
      }
    } else {
      gridApi.deselectAll();
    }
  }, [gridApi, selectedRow, scrollToSelection]);

  // Configure column definitions
  const columnDefs = useMemo<ColDef[]>(() => {
    // Icon column configuration - include when:
    // 1. Dragging is enabled (for drag handle), OR
    // 2. groupHeaderRenderer is provided (for header row colSpan rendering)
    const needsIconColumn = !disableDragging || groupHeaderRenderer;
    const iconColumn: ColDef | null = !needsIconColumn
      ? null
      : {
          headerName: '',
          field: 'icon',
          cellRenderer: IconCellRenderer,
          // use custom logic, not this
          rowDrag: false,
          colSpan: (params) => (params.data?.header ? columns.length + 1 : 1),
          width: scaledIconWidth,
          minWidth: scaledIconWidth,
          maxWidth: scaledIconWidth,
          suppressSizeToFit: true,
          suppressMovable: true,
          lockPosition: true,
          lockVisible: true, // Prevent column state from hiding this column
          suppressNavigable: true,
          sortable: false,
          cellClass: (params) => {
            const classes = [];
            if (params.data?.header) {
              classes.push('header-cell');
            } else {
              classes.push('icon-cell');
            }
            return classes;
          },
        };

    // Data columns configuration
    const dataColumns: ColDef[] = columns.map((col) => {
      // Check if this is a button column (has buttonText or onClick)
      const isButtonColumn = 'buttonText' in col || 'onClick' in col;

      // Destructure to exclude custom properties that aren't valid ColDef properties
      const {
        key,
        buttonText,
        onClick,
        align,
        sort,
        sortable,
        comparator,
        headerClass: customHeaderClass,
        headerComponent,
        headerComponentParams,
        ...validColDefProps
      } = col;

      return {
        // Use key as colId for consistent identification
        colId: key,
        // For button columns without field/headerName, provide defaults
        field: col.field,
        headerName: col.headerName || '',
        ...validColDefProps,
        cellClass: (params) => {
          const classes = [];
          if (align) classes.push(`text-${align}`);
          // If the column has its own cellClass function, call it and merge results
          if (col.cellClass) {
            const customClasses =
              typeof col.cellClass === 'function'
                ? col.cellClass(params)
                : col.cellClass;
            if (typeof customClasses === 'string') {
              return customClasses
                ? `${classes.join(' ')} ${customClasses}`
                : classes.join(' ');
            }
          }
          return classes.join(' ');
        },
        headerClass:
          [align ? `text-${align}` : '', customHeaderClass || '']
            .filter(Boolean)
            .join(' ') || undefined,
        // Custom header component for special headers (e.g., account balance)
        ...(headerComponent === 'AccountBalanceHeader' && {
          headerComponent: AccountBalanceHeader,
          headerComponentParams: headerComponentParams || {},
        }),
        cellStyle: align ? { textAlign: align } : undefined,
        suppressSizeToFit: !!col.width,
        valueFormatter: col.valueFormatter || fieldFormatter,
        // Pass through maxWidth if explicitly specified (allows flex columns with max constraint)
        ...(col.maxWidth ? { maxWidth: col.maxWidth } : {}),
        // Check if this column will be pinned (frozen actions column)
        ...(() => {
          const isActionsColumn = key.toLowerCase().includes('action') || col.headerName?.toLowerCase() === 'actions';
          const willBePinned = freezeActionsColumn && isActionsColumn;

          // When sizingMode is 'flex', columns without explicit width get flex:1
          // Columns with explicit width get locked via minWidth/maxWidth (e.g., Icon, Actions columns)
          // When sizingMode is 'autoSize', use the column's defined flex or none (widths are remembered)
          // Pinned columns should NOT flex - they auto-size to content
          const sizeProps = col.width
            ? { minWidth: col.width, ...(!col.maxWidth && { maxWidth: col.width }) }
            : willBePinned
              ? { suppressSizeToFit: true } // Pinned columns: auto-size to content, not affected by sizeColumnsToFit
              : { flex: sizingMode === 'autoSize' ? col.flex : 1 };

          // Pin actions column when freeze setting is enabled
          const pinnedProps = willBePinned ? { pinned: 'right' as const } : {};

          // Use custom header with pin icon when pinned
          const headerProps = willBePinned
            ? { headerComponent: PinnedActionsHeader }
            : {};

          return { ...sizeProps, ...pinnedProps, ...headerProps };
        })(),
        // Sorting configuration
        // When serverSorted is true, columns are still clickable but no client-side sorting
        ...(sort && !serverSorted && { sort }),
        sortable: sortable ?? false,
        ...(comparator && !serverSorted && { comparator }),
        // Auto-configure button columns using the simplified syntax
        ...(isButtonColumn && {
          cellRenderer: ButtonCellRenderer,
          cellRendererParams: {
            buttonText,
            onClick,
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
        ...(col.cellRenderer === 'TrackingCellRenderer' && {
          cellRenderer: TrackingCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'PlannerAutoPayCellRenderer' && {
          cellRenderer: PlannerAutoPayCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'NameWithBadgeCellRenderer' && {
          cellRenderer: NameWithBadgeCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'HistoryNameWithBadgeCellRenderer' && {
          cellRenderer: HistoryNameWithBadgeCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'HistoryIconCellRenderer' && {
          cellRenderer: HistoryIconCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'DueDateCellRenderer' && {
          cellRenderer: DueDateCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'ShareIconCellRenderer' && {
          cellRenderer: ShareIconCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'AmountCellRenderer' && {
          cellRenderer: AmountCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'CheckboxCellRenderer' && {
          cellRenderer: CheckboxCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'LucideIconCellRenderer' && {
          cellRenderer: LucideIconCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'SvgPreviewCellRenderer' && {
          cellRenderer: SvgPreviewCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'EditableTextCellRenderer' && {
          cellRenderer: EditableTextCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'PublishedCellRenderer' && {
          cellRenderer: PublishedCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'AICellRenderer' && {
          cellRenderer: AICellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'RevokedCellRenderer' && {
          cellRenderer: RevokedCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'StarCellRenderer' && {
          cellRenderer: StarCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'LikedCellRenderer' && {
          cellRenderer: LikedCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'DateTimeCellRenderer' && {
          cellRenderer: DateTimeCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'ProfileActionsCellRenderer' && {
          cellRenderer: ProfileActionsCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
        ...(col.cellRenderer === 'CommunityActionsCellRenderer' && {
          cellRenderer: CommunityActionsCellRenderer,
          cellRendererParams: col.cellRendererParams || {},
        }),
      };
    });

    return iconColumn ? [iconColumn, ...dataColumns] : dataColumns;
  }, [columns, disableDragging, groupHeaderRenderer, scaledIconWidth, dateFormat, fieldFormatter, serverSorted, sizingMode, freezeActionsColumn]);

  // Default comparator for case-insensitive string sorting
  const defaultComparator = useCallback((valueA: any, valueB: any) => {
    if (valueA === null && valueB === null) return 0;
    if (valueA === null) return -1;
    if (valueB === null) return 1;

    if (typeof valueA === 'string' && typeof valueB === 'string') {
      return valueA.toLowerCase().localeCompare(valueB.toLowerCase());
    }

    return valueA < valueB ? -1 : valueA > valueB ? 1 : 0;
  }, []);

  // Default column configuration
  const defaultColDef = useMemo(
    () => ({
      sortable: false,
      resizable: true,
      comparator: defaultComparator,
    }),
    [defaultComparator],
  );

  // Grid options configuration
  const gridOptions = useMemo<GridOptions>(
    () => ({
      theme: 'legacy',
      headerHeight: scaledRowHeight,
      rowHeight: scaledRowHeight,
      getRowHeight: (params) => {
        // Check if this is a header row and if we're on a larger screen
        if (params.data?.header) {
          // Return a larger height for header rows on tablet/desktop
          return scaledRowHeight * 1.25; // 25% larger for header rows
        }
        // Use default row height for all other rows
        return scaledRowHeight;
      },
      rowSelection: {
        mode: 'singleRow',
        checkboxes: false,
        headerCheckbox: false,
        enableClickSelection: true,
        isRowSelectable: (params) => !params.data?.header,
      },
      suppressTouch: false,
      enableBrowserTooltips: false,
      enableCellTextSelection: false,
      animateRows: true,
      getRowId: (params) => params.data.id,
      getRowClass: (params) => {
        const baseClass = params.data?.header ? 'header-row' : '';
        return getRowClass ? `${baseClass} ${getRowClass(params)}` : baseClass;
      },
      suppressDragLeaveHidesColumns: true,
      rowDragManaged: !disableDragging,
      rowDragMultiRow: false,
      rowDragEntireRow: false,
      cellSelection: false,
      suppressMoveWhenRowDragging: false,
      suppressRowVirtualisation: false,
      // Critical for resizing column headers on Android/Chrome
      suppressColumnVirtualisation: true,
      // Critical for resizing column headers on Android/Chrome
      suppressHorizontalScroll: true,
      // Track when drag starts
      onRowDragLeave: disableDragging
        ? undefined
        : (event) => {
            isDragging.current = true;
            setIsDraggingState(true);
            lastValidRowIndex.current = event.node.rowIndex;
          },
      // Track when drag enters a valid position
      onRowDragEnter: disableDragging
        ? undefined
        : (event: RowDragEnterEvent) => {
            isDragging.current = true;
            setIsDraggingState(true);
            // Store original position on first enter (drag start)
            if (originalRowIndex.current === null) {
              originalRowIndex.current = event.node.rowIndex;
            }
            lastValidRowIndex.current = event.node.rowIndex;
            draggedData.current = event.node.data;
          },
      // Handle normal drag end
      onRowDragEnd: disableDragging
        ? undefined
        : (event: RowDragEndEvent) => {
            isDragging.current = false;
            setIsDraggingState(false);
            const toIndex = event.node.rowIndex;
            const fromIndex = originalRowIndex.current;

            // Check if drag crossed a header row (group boundary) - only when cross-header drag is disabled
            if (!allowCrossHeaderDrag && groupHeaderRenderer && fromIndex !== null && toIndex !== null && fromIndex !== toIndex) {
              const minIdx = Math.min(fromIndex, toIndex);
              const maxIdx = Math.max(fromIndex, toIndex);
              let crossedHeader = false;

              for (let i = minIdx; i <= maxIdx; i++) {
                const rowNode = event.api.getDisplayedRowAtIndex(i);
                if (rowNode?.data?.header) {
                  crossedHeader = true;
                  break;
                }
              }

              if (crossedHeader) {
                // Reset grid to original data order - don't allow cross-group drag
                event.api.setGridOption('rowData', rows);
                originalRowIndex.current = null;
                lastValidRowIndex.current = null;
                draggedData.current = null;
                return;
              }
            }

            if (draggedData.current !== null && toIndex !== null) {
              onReorder?.(draggedData.current, toIndex);
            }
            originalRowIndex.current = null;
            lastValidRowIndex.current = null;
            draggedData.current = null;
          },
      // Handle drag stopped (includes when mouse is released outside grid)
      onDragStopped: disableDragging
        ? undefined
        : (event) => {
            if (
              isDragging.current &&
              lastValidRowIndex.current !== null &&
              draggedData.current !== null
            ) {
              isDragging.current = false;
              setIsDraggingState(false);
              const fromIndex = originalRowIndex.current;
              const toIndex = lastValidRowIndex.current;

              // Check if drag crossed a header row (group boundary) - only when cross-header drag is disabled
              if (!allowCrossHeaderDrag && groupHeaderRenderer && fromIndex !== null && toIndex !== null && fromIndex !== toIndex) {
                const minIdx = Math.min(fromIndex, toIndex);
                const maxIdx = Math.max(fromIndex, toIndex);
                let crossedHeader = false;

                for (let i = minIdx; i <= maxIdx; i++) {
                  const rowNode = event.api.getDisplayedRowAtIndex(i);
                  if (rowNode?.data?.header) {
                    crossedHeader = true;
                    break;
                  }
                }

                if (crossedHeader) {
                  // Reset grid to original data order
                  event.api.setGridOption('rowData', rows);
                  originalRowIndex.current = null;
                  lastValidRowIndex.current = null;
                  draggedData.current = null;
                  return;
                }
              }

              onReorder?.(draggedData.current, toIndex);
              originalRowIndex.current = null;
              lastValidRowIndex.current = null;
              draggedData.current = null;
            } else {
              // Ensure dragging state is cleared even if no reorder happened
              setIsDraggingState(false);
              originalRowIndex.current = null;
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
      // Server-side sorting: call onSortChanged when user clicks column header
      onSortChanged: serverSorted && onSortChanged
        ? (event) => {
            const sortModel = event.api.getColumnState()
              .filter((col) => col.sort)
              .map((col) => ({ colId: col.colId, sort: col.sort }));

            if (sortModel.length > 0) {
              const { colId, sort } = sortModel[0];
              onSortChanged({ columnKey: colId ?? '', direction: sort as 'asc' | 'desc' });
            } else {
              // Sort cleared - could call with null direction if needed
            }
          }
        : undefined,
      suppressMovableColumns: false,
      suppressColumnMoveAnimation: true,
      // Column state persistence is handled by ColumnStateService in onGridReady
      // Register components
      components: {
        buttonCellRenderer: ButtonCellRenderer,
      },
      onFirstDataRendered: handleFirstDataRendered,
    }),
    [
      disableDragging,
      getRowClass,
      onReorder,
      onRowClick,
      onRowDoubleClick,
      gridId,
      scaledRowHeight,
      serverSorted,
      onSortChanged,
      rows,
      groupHeaderRenderer,
      allowCrossHeaderDrag,
      handleFirstDataRendered,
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
      try {
        // Register column definitions so the service knows which columns have flex
        columnStateService.registerColumnDefs(gridId, columnDefs);

        const { restored, sizingMode: savedMode, freezeActionsColumn: savedFreezeActions } =
          await columnStateService.restoreColumnState(gridId, params.api);

        if (restored) {
          setSizingMode(savedMode);
          setFreezeActionsColumn(savedFreezeActions);

          // Explicitly ensure pinned actions column has correct state after restore
          if (savedFreezeActions) {
            applyActionsColumnState(params.api, true, savedMode);
          }
        } else {
          // No saved state - use device-appropriate defaults
          const defaultMode = isMobile ? 'autoSize' : 'flex';
          const defaultFreezeActions = isMobile && hasActionsColumn;

          setSizingMode(defaultMode);
          setFreezeActionsColumn(defaultFreezeActions);
          columnStateService.setSizingMode(gridId, defaultMode, params.api);

          if (defaultMode === 'flex') {
            // Size columns to fit on first load
            setTimeout(() => {
              try {
                const gridElement = document.querySelector('.ag-root-wrapper') as HTMLElement;
                if (gridElement && gridElement.offsetWidth > 0) {
                  params.api.sizeColumnsToFit();
                }
              } catch {
                console.debug(`[DataGrid ${gridId}] Grid not ready for sizeColumnsToFit yet`);
              }
            }, 0);
          } else {
            // autoSize mode - trigger auto-sizing after data renders
            // We do this here instead of onFirstDataRendered because that callback
            // may fire before this async loadColumnState completes
            setTimeout(() => {
              handleAutoSizeColumns(params.api);
              columnStateService.setAutoSizedOnce(gridId, true);
              // Apply freeze actions if needed
              if (defaultFreezeActions) {
                applyActionsColumnState(params.api, true, defaultMode);
              }
              columnStateService.saveColumnState(gridId, params.api);
            }, 100);
          }
        }

        // Update column visibility state for settings dialog
        updateColumnVisibilityState(params.api);

        // Setup auto-save for column state changes
        const cleanup = columnStateService.setupAutoSave(gridId, params.api);

        // Update cleanup function
        const existingCleanup = clickListenerCleanup.current;
        clickListenerCleanup.current = () => {
          cleanup();
          existingCleanup?.();
        };
      } catch (error) {
        console.error(`[DataGrid ${gridId}] Error loading column state:`, error);
        // Even if column state fails, size columns to fit
        setTimeout(() => {
          try {
            const gridElement = document.querySelector('.ag-root-wrapper') as HTMLElement;
            if (gridElement && gridElement.offsetWidth > 0) {
              params.api.sizeColumnsToFit();
            }
          } catch (sizeError) {
            console.error(`[DataGrid ${gridId}] Error sizing columns:`, sizeError);
          }
        }, 0);
      } finally {
        console.log(`[DataGrid ${gridId}] Setting grid ready`);
        setIsGridReady(true);
      }
    };

    loadColumnState();
  };

  // Theme change cell refresh
  useEffect(() => {
    if (gridApi) {
      gridApi.refreshCells({ force: true });
    }
  }, [isDark, gridApi]);

  // Refresh cells when row data changes (needed for cell renderers that read nested data)
  useEffect(() => {
    if (gridApi && isGridReady) {
      gridApi.refreshCells({ force: true });
    }
  }, [rows, gridApi, isGridReady]);

  // Refresh cells when refreshTrigger changes (for cell renderers that read external state via refs)
  useEffect(() => {
    if (gridApi && isGridReady && refreshTrigger !== undefined) {
      gridApi.refreshCells({ force: true });
    }
  }, [refreshTrigger, gridApi, isGridReady]);

  // Note: Column state is automatically saved by ColumnStateService.setupAutoSave()
  // No need to manually save/restore on every row change - that was causing issues
  // where column state would reset when selecting rows

  // Apply column definitions only when columns actually change (add/remove)
  const prevColCount = useRef<number>(0);
  useEffect(() => {
    if (gridApi && isGridReady && columnDefs) {
      const newColCount = columnDefs.length;
      // Only update if column count changed (columns added/removed)
      if (prevColCount.current !== newColCount) {
        prevColCount.current = newColCount;
        gridApi.setGridOption('columnDefs', columnDefs);

        // Re-register column definitions to update flex column tracking
        columnStateService.registerColumnDefs(gridId, columnDefs);

        // Restore state after column structure changes, then update visibility
        setTimeout(() => {
          columnStateService.restoreColumnState(gridId, gridApi).then(({ freezeActionsColumn: savedFreezeActions, sizingMode: savedMode }) => {
            // Explicitly ensure pinned actions column has correct state after restore
            if (savedFreezeActions) {
              applyActionsColumnState(gridApi, true, savedMode);
            }
            updateColumnVisibilityState(gridApi);
          });
        }, 0);
      }
    }
  }, [columnDefs, gridApi, isGridReady, gridId, updateColumnVisibilityState, applyActionsColumnState]);

  // Ensure pinned actions column never has flex - runs after any relevant state change
  // Also re-applies when fontSize changes to update the scaled width
  useEffect(() => {
    if (!gridApi || !isGridReady) return;

    if (freezeActionsColumn) {
      // Use setTimeout to ensure this runs after AG Grid processes any column definition changes
      setTimeout(() => {
        applyActionsColumnState(gridApi, true, sizingMode);
      }, 0);
    }
  }, [gridApi, isGridReady, freezeActionsColumn, sizingMode, fontSize, applyActionsColumnState]);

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

  // Notify parent when settings dialog opener is ready
  // Use ref to track if we've already notified to prevent infinite loop
  const settingsReadyNotified = useRef(false);
  useEffect(() => {
    if (onSettingsReady && isGridReady && !settingsReadyNotified.current) {
      settingsReadyNotified.current = true;
      onSettingsReady(() => setIsSettingsDialogOpen(true));
    }
  }, [onSettingsReady, isGridReady]);

  // Refresh grid when font size changes to recalculate row heights and column widths
  useEffect(() => {
    if (gridApi) {
      const fontSizeChanged = prevFontSize.current !== fontSize;
      prevFontSize.current = fontSize;

      // Update column definitions with new scaled widths
      gridApi.setGridOption('columnDefs', columnDefs);

      // Only reset column state if font size actually changed
      // Otherwise we lose saved column widths/ordering when regular updates happen
      if (fontSizeChanged) {
        gridApi.resetColumnState();
      }

      // Update grid properties for new row height
      gridApi.setGridOption('headerHeight', scaledRowHeight);
      gridApi.setGridOption('rowHeight', scaledRowHeight);

      // Update getRowHeight function with new scaledRowHeight value
      gridApi.setGridOption('getRowHeight', (params) => {
        if (params.data?.header) {
          return scaledRowHeight * 1.25; // 25% larger for header rows
        }
        return scaledRowHeight;
      });

      // Reset row heights to force recalculation of custom heights (e.g., header rows)
      gridApi.resetRowHeights();

      // Refresh header to apply height changes
      gridApi.refreshHeader();

      // Force refresh to apply changes
      gridApi.refreshCells({ force: true });
    }
  }, [gridApi, fontSize, scaledRowHeight, columnDefs]);

  // Grid style configuration
  const gridStyle: React.CSSProperties = {
    height: '100%',
    width: '100%',
    opacity: isGridReady ? 1 : 0,
    transition: 'opacity 0.5s ease-in',
  };

  return (
    <>
      <div
        className={`custom-grid-theme ${isDark ? 'dark-theme' : 'light-theme'} ${isDraggingState ? 'is-dragging' : ''} ${className}`}
        style={gridStyle}
        data-testid={dataTestId}
      >
        <AgGridReact
          rowData={rows}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          gridOptions={gridOptions}
          onGridReady={handleGridReady}
          context={{
            groupHeaderRenderer,
            disableDragging,
          }}
        />
      </div>
      <GridSettingsDialog
        isOpen={isSettingsDialogOpen}
        onClose={() => setIsSettingsDialogOpen(false)}
        sizingMode={sizingMode}
        onSizingModeChange={handleSizingModeChange}
        onReAutoSize={handleReAutoSize}
        onResetToDefaults={handleResetToDefaults}
        columns={columnVisibility}
        onColumnVisibilityChange={handleColumnVisibilityChange}
        onColumnReorder={handleColumnReorder}
        hasActionsColumn={hasActionsColumn}
        freezeActionsColumn={freezeActionsColumn}
        onFreezeActionsColumnChange={handleFreezeActionsColumnChange}
      />
    </>
  );
};
