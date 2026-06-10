import { GridApi, ColumnState } from 'ag-grid-community';
import { StorageUtils } from '@/core/utils/StorageUtils';

// Columns that should never be saved/restored - they are always rendered by DataGrid
const EXCLUDED_FROM_STATE = new Set(['icon', 'icn', 'drag-handle', 'checkbox']);

export type GridSizingMode = 'flex' | 'autoSize';

interface GridStateV2 {
  version: 2;
  sizingMode: GridSizingMode;
  autoSizedOnce: boolean;
  columns: ColumnState[];
}

function isLegacyState(state: unknown): state is ColumnState[] {
  return Array.isArray(state);
}

function migrateToV2(legacyState: ColumnState[]): GridStateV2 {
  return {
    version: 2,
    sizingMode: 'flex',
    autoSizedOnce: false,
    columns: legacyState,
  };
}

export interface RestoreResult {
  restored: boolean;
  sizingMode: GridSizingMode;
  autoSizedOnce: boolean;
}

export class ColumnStateService {
  private static instance: ColumnStateService;
  private pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
  private completeColumnState = new Map<string, ColumnState[]>();
  private allColumnIds = new Map<string, string[]>();
  // Map of gridId -> Map of colId -> flex value (for columns that have flex defined)
  private flexColumnValues = new Map<string, Map<string, number>>();
  // Set of gridId -> Set of colIds that have explicit fixed width (should NOT get flex)
  private fixedWidthColumns = new Map<string, Set<string>>();
  private sizingModes = new Map<string, GridSizingMode>();
  private autoSizedOnceFlags = new Map<string, boolean>();
  // Map of gridId -> ordered list of column IDs from column definitions
  private columnDefinitionOrder = new Map<string, string[]>();

  private constructor() {}

  static getInstance(): ColumnStateService {
    if (!ColumnStateService.instance) {
      ColumnStateService.instance = new ColumnStateService();
    }
    return ColumnStateService.instance;
  }

  registerColumnDefs(
    gridId: string,
    columnDefs: {
      flex?: number | null;
      width?: number;
      colId?: string;
      key?: string;
    }[],
  ): void {
    const flexCols = new Map<string, number>();
    const fixedWidthCols = new Set<string>();
    const definitionOrder: string[] = [];
    columnDefs.forEach((col) => {
      // DataGridColumn uses 'key', AG Grid uses 'colId' - support both
      const colId = col.colId || col.key;
      if (!colId) return;
      // Track column definition order for inserting new columns in correct position
      definitionOrder.push(colId);
      // Track columns with explicit flex value
      if (col.flex) {
        flexCols.set(colId, col.flex);
      }
      // Track columns with explicit fixed width (these should NOT get flex)
      if (col.width) {
        fixedWidthCols.add(colId);
      }
    });
    this.flexColumnValues.set(gridId, flexCols);
    this.fixedWidthColumns.set(gridId, fixedWidthCols);
    this.columnDefinitionOrder.set(gridId, definitionOrder);
  }

  getSizingMode(gridId: string): GridSizingMode {
    return this.sizingModes.get(gridId) ?? 'flex';
  }

  getAutoSizedOnce(gridId: string): boolean {
    return this.autoSizedOnceFlags.get(gridId) ?? false;
  }

  setAutoSizedOnce(gridId: string, value: boolean): void {
    this.autoSizedOnceFlags.set(gridId, value);
  }

  async setSizingMode(
    gridId: string,
    mode: GridSizingMode,
    gridApi: GridApi,
  ): Promise<void> {
    this.sizingModes.set(gridId, mode);

    if (mode === 'flex') {
      this.autoSizedOnceFlags.set(gridId, false);
    }

    // Save immediately (not debounced) to prevent race condition:
    // When sizingMode changes, columnDefs recalculates, which triggers a restore.
    // If the save is debounced, the restore runs first and loads stale data.
    await this.saveColumnState(gridId, gridApi, true);
  }

  async saveColumnState(
    gridId: string,
    gridApi: GridApi,
    immediate = false,
  ): Promise<void> {
    // Cancel any pending debounced save
    const pending = this.pendingSaves.get(gridId);
    if (pending) {
      clearTimeout(pending);
      this.pendingSaves.delete(gridId);
    }

    // IMPORTANT: Capture state immediately from the grid API while it's still valid.
    // This ensures we have the current state even if the grid is destroyed before
    // the debounced storage write happens.
    if (gridApi.isDestroyed()) {
      return;
    }

    const visibleState = gridApi.getColumnState();
    if (!visibleState) {
      return;
    }

    // Filter out columns that should never be persisted (icon, checkbox, etc.)
    const filteredState = visibleState.filter(
      (col) => !EXCLUDED_FROM_STATE.has(col.colId!),
    );

    const sizingMode = this.sizingModes.get(gridId) ?? 'flex';
    const shouldRememberWidths = sizingMode === 'autoSize';
    const flexCols =
      this.flexColumnValues.get(gridId) || new Map<string, number>();
    const fixedWidthCols =
      this.fixedWidthColumns.get(gridId) || new Set<string>();

    const stateToSave = filteredState.map((col) => {
      // Pinned columns should never have flex (they auto-size)
      const isPinned = col.pinned === 'left' || col.pinned === 'right';
      // Fixed-width columns (like icon) should keep their width and never get flex
      const isFixedWidth = fixedWidthCols.has(col.colId!);

      if (isPinned) {
        // Pinned columns: strip width and flex, let them auto-size to content
        const { width: _width, flex: _flex, ...restOfCol } = col;
        return restOfCol;
      } else if (isFixedWidth) {
        // Fixed-width columns: preserve width, strip flex
        const { flex: _flex, ...restOfCol } = col;
        return restOfCol;
      } else if (!shouldRememberWidths) {
        // Flex mode: strip widths, add flex for ALL flex columns
        // Use original flex value if defined, otherwise default to 1
        // This matches DataGrid.tsx behavior: { flex: col.flex ?? 1 }
        const { width: _width, flex: _flex, ...restOfCol } = col;
        const flexValue = flexCols.get(col.colId!) ?? 1;
        return { ...restOfCol, flex: flexValue };
      } else {
        // Auto-size mode: preserve explicit widths (strip flex to avoid conflicts)
        const { flex: _flex, ...restOfCol } = col;
        return restOfCol;
      }
    });

    const previousComplete =
      this.completeColumnState.get(gridId) || stateToSave;
    const visibleIds = new Set(stateToSave.map((col) => col.colId));
    const newCompleteState: ColumnState[] = [];
    const processedIds = new Set<string>();

    for (const col of stateToSave) {
      newCompleteState.push(col);
      processedIds.add(col.colId!);
    }

    for (const prevCol of previousComplete) {
      if (!visibleIds.has(prevCol.colId) && !processedIds.has(prevCol.colId!)) {
        let insertIndex = newCompleteState.length;
        const prevIndex = previousComplete.indexOf(prevCol);

        for (let i = prevIndex + 1; i < previousComplete.length; i++) {
          const nextCol = previousComplete[i];
          const nextIndex = newCompleteState.findIndex(
            (c) => c.colId === nextCol.colId,
          );
          if (nextIndex !== -1) {
            insertIndex = nextIndex;
            break;
          }
        }

        if (insertIndex === newCompleteState.length) {
          for (let i = prevIndex - 1; i >= 0; i--) {
            const beforeCol = previousComplete[i];
            const beforeIndex = newCompleteState.findIndex(
              (c) => c.colId === beforeCol.colId,
            );
            if (beforeIndex !== -1) {
              insertIndex = beforeIndex + 1;
              break;
            }
          }
        }

        newCompleteState.splice(insertIndex, 0, { ...prevCol, hide: true });
        processedIds.add(prevCol.colId!);
      }
    }

    // Update in-memory state immediately (this is the critical fix)
    const allColumnIds = newCompleteState.map((col) => col.colId!);
    this.allColumnIds.set(gridId, allColumnIds);
    this.completeColumnState.set(gridId, newCompleteState);

    // Prepare the state to write to storage
    const stateV2: GridStateV2 = {
      version: 2,
      sizingMode,
      autoSizedOnce: this.autoSizedOnceFlags.get(gridId) ?? false,
      columns: newCompleteState,
    };

    const writeToStorage = async () => {
      try {
        const key = `grid-state-${gridId}`;
        await StorageUtils.set(key, JSON.stringify(stateV2));
      } catch (error) {
        console.error(`Failed to save column state for grid ${gridId}:`, error);
      }
    };

    if (immediate) {
      // Save immediately without debouncing
      await writeToStorage();
    } else {
      // Debounce storage write to prevent excessive writes during rapid changes
      const timeoutId = setTimeout(async () => {
        await writeToStorage();
        this.pendingSaves.delete(gridId);
      }, 300);

      this.pendingSaves.set(gridId, timeoutId);
    }
  }

  /**
   * Flushes any pending debounced saves for a grid by writing the in-memory state to storage.
   * Call this before the grid is destroyed to ensure changes are persisted.
   */
  async flushPendingSave(gridId: string): Promise<void> {
    const pending = this.pendingSaves.get(gridId);
    if (pending) {
      clearTimeout(pending);
      this.pendingSaves.delete(gridId);

      // Write the in-memory state to storage
      const completeState = this.completeColumnState.get(gridId);
      if (completeState) {
        try {
          const stateV2: GridStateV2 = {
            version: 2,
            sizingMode: this.sizingModes.get(gridId) ?? 'flex',
            autoSizedOnce: this.autoSizedOnceFlags.get(gridId) ?? false,
            columns: completeState,
          };
          const key = `grid-state-${gridId}`;
          await StorageUtils.set(key, JSON.stringify(stateV2));
        } catch (error) {
          console.error(
            `Failed to flush column state for grid ${gridId}:`,
            error,
          );
        }
      }
    }
  }

  /**
   * Merges new columns (from column definitions but not in saved state) into the state.
   * Static columns are hidden by default (preserves user's visibility preferences when app adds new columns).
   * Dynamic columns (like account balance columns with 'tot_' prefix) are visible by default since they're
   * budget-specific and users expect to see their accounts.
   * Inserts new columns in their correct position based on the column definition order.
   */
  private mergeNewColumnsAsHidden(
    savedColumns: ColumnState[],
    gridId: string,
  ): ColumnState[] {
    const definitionOrder = this.columnDefinitionOrder.get(gridId);
    if (!definitionOrder || definitionOrder.length === 0) {
      return savedColumns;
    }

    const savedColIds = new Set(savedColumns.map((col) => col.colId));
    const newColIds = definitionOrder.filter(
      (colId) => !savedColIds.has(colId) && !EXCLUDED_FROM_STATE.has(colId),
    );

    if (newColIds.length === 0) {
      return savedColumns;
    }

    // Start with the saved columns
    const result: ColumnState[] = [...savedColumns];

    // For each new column, find where to insert it based on definition order
    for (const newColId of newColIds) {
      const defIndex = definitionOrder.indexOf(newColId);

      // Find the last column that comes before this one in the definition AND exists in result
      let insertAfterIndex = -1;
      for (let i = defIndex - 1; i >= 0; i--) {
        const beforeColId = definitionOrder[i];
        const resultIndex = result.findIndex(
          (col) => col.colId === beforeColId,
        );
        if (resultIndex !== -1) {
          insertAfterIndex = resultIndex;
          break;
        }
      }

      // Account balance columns (tot_*) are visible by default since they're dynamic per-budget.
      // Static columns are hidden by default to preserve user's visibility preferences.
      const isAccountColumn = newColId.startsWith('tot_');
      const newCol: ColumnState = { colId: newColId, hide: !isAccountColumn };
      if (insertAfterIndex === -1) {
        // No preceding column found, insert at the beginning
        result.unshift(newCol);
      } else {
        // Insert after the found column
        result.splice(insertAfterIndex + 1, 0, newCol);
      }
    }

    return result;
  }

  /**
   * Prepares column state for applying to the grid based on sizing mode.
   * Extracted to allow synchronous application when using cached state.
   */
  private prepareStateToApply(
    columns: ColumnState[],
    sizingMode: GridSizingMode,
    gridId: string,
  ): ColumnState[] {
    const shouldRememberWidths = sizingMode === 'autoSize';
    const flexCols =
      this.flexColumnValues.get(gridId) || new Map<string, number>();
    const fixedWidthCols =
      this.fixedWidthColumns.get(gridId) || new Set<string>();

    // Filter out excluded columns (backwards compatibility with old saved state)
    return columns
      .filter((col) => !EXCLUDED_FROM_STATE.has(col.colId!))
      .map((col: ColumnState) => {
        const { flex: _flex, ...restOfCol } = col;
        const isPinned = col.pinned === 'left' || col.pinned === 'right';
        // Fixed-width columns (like icon) should keep their width and never get flex
        const isFixedWidth = fixedWidthCols.has(col.colId!);

        if (isPinned) {
          // Pinned columns: no width, no flex - let them auto-size to content
          const { width: _width, ...withoutWidth } = restOfCol;
          return withoutWidth;
        } else if (isFixedWidth) {
          // Fixed-width columns: preserve width, no flex
          return restOfCol;
        } else if (!shouldRememberWidths) {
          // Flex mode: remove width, add flex for ALL flex columns
          // Use original flex value if defined, otherwise default to 1
          // This matches DataGrid.tsx behavior: { flex: col.flex ?? 1 }
          const { width: _width, ...withoutWidth } = restOfCol;
          const flexValue = flexCols.get(col.colId!) ?? 1;
          return { ...withoutWidth, flex: flexValue };
        } else {
          // Auto-size mode: preserve saved widths, NEVER add flex
          // AG Grid prefers flex over width, so any flex would override saved widths.
          // If no saved width exists, the column will be auto-sized by handleFirstDataRendered().
          return restOfCol;
        }
      });
  }

  /**
   * Synchronously loads column state from localStorage into memory cache.
   * Use this for initial state to prevent flash of default column order.
   * Capacitor Preferences stores values in localStorage with 'CapacitorStorage.' prefix on web.
   */
  loadColumnStateSync(
    gridId: string,
  ): { sizingMode: GridSizingMode; autoSizedOnce: boolean } | null {
    // Check if already cached
    const cachedSizingMode = this.sizingModes.get(gridId);
    if (cachedSizingMode !== undefined) {
      return {
        sizingMode: cachedSizingMode,
        autoSizedOnce: this.autoSizedOnceFlags.get(gridId) ?? false,
      };
    }

    // Load from localStorage synchronously
    try {
      const key = `grid-state-${gridId}`;
      const savedState = StorageUtils.getSync(key);

      if (!savedState) {
        return null;
      }

      let parsed = JSON.parse(savedState);

      // Handle legacy state format (just migrate in memory, async save will happen on next change)
      if (isLegacyState(parsed)) {
        parsed = migrateToV2(parsed);
      }

      const { sizingMode, autoSizedOnce, columns } = parsed as GridStateV2;

      // Filter out excluded columns (icon, checkbox, etc.) - they should never be in saved state
      const filteredColumns = columns.filter(
        (c: ColumnState) => !EXCLUDED_FROM_STATE.has(c.colId!),
      );

      // Cache in memory for subsequent restores
      this.completeColumnState.set(gridId, filteredColumns);
      this.sizingModes.set(gridId, sizingMode);
      this.autoSizedOnceFlags.set(gridId, autoSizedOnce);

      const columnIds = filteredColumns.map((c: ColumnState) => c.colId!);
      this.allColumnIds.set(gridId, columnIds);

      return { sizingMode, autoSizedOnce };
    } catch (error) {
      console.error(
        `Failed to load column state sync for grid ${gridId}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Returns the saved column order from cache (call loadColumnStateSync first).
   * Returns null if no saved state exists.
   */
  getSavedColumnOrder(gridId: string): string[] | null {
    const cachedColumns = this.completeColumnState.get(gridId);
    if (!cachedColumns) return null;
    return cachedColumns.map((c) => c.colId!);
  }

  /**
   * Synchronously restores column state from cache to the grid.
   * Call loadColumnStateSync first to populate the cache.
   */
  restoreColumnStateSync(gridId: string, gridApi: GridApi): RestoreResult {
    const cachedColumns = this.completeColumnState.get(gridId);
    const cachedSizingMode = this.sizingModes.get(gridId);
    const cachedAutoSizedOnce = this.autoSizedOnceFlags.get(gridId);

    if (cachedColumns && cachedSizingMode !== undefined) {
      // Merge any new columns (from definitions but not in saved state) as hidden
      const mergedColumns = this.mergeNewColumnsAsHidden(cachedColumns, gridId);
      const stateToApply = this.prepareStateToApply(
        mergedColumns,
        cachedSizingMode,
        gridId,
      );
      gridApi.applyColumnState({
        state: stateToApply,
        applyOrder: true,
      });
      return {
        restored: true,
        sizingMode: cachedSizingMode,
        autoSizedOnce: cachedAutoSizedOnce ?? false,
      };
    }

    return { restored: false, sizingMode: 'flex', autoSizedOnce: false };
  }

  async restoreColumnState(
    gridId: string,
    gridApi: GridApi,
  ): Promise<RestoreResult> {
    // First check in-memory cache (from previous restore in this session).
    const cachedColumns = this.completeColumnState.get(gridId);
    const cachedSizingMode = this.sizingModes.get(gridId);
    const cachedAutoSizedOnce = this.autoSizedOnceFlags.get(gridId);

    if (cachedColumns && cachedSizingMode !== undefined) {
      // Merge any new columns (from definitions but not in saved state) as hidden
      const mergedColumns = this.mergeNewColumnsAsHidden(cachedColumns, gridId);
      const stateToApply = this.prepareStateToApply(
        mergedColumns,
        cachedSizingMode,
        gridId,
      );
      gridApi.applyColumnState({
        state: stateToApply,
        applyOrder: true,
      });
      return {
        restored: true,
        sizingMode: cachedSizingMode,
        autoSizedOnce: cachedAutoSizedOnce ?? false,
      };
    }

    // No cache - read from storage (first restore for this grid)
    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);

      if (!savedState) {
        return { restored: false, sizingMode: 'flex', autoSizedOnce: false };
      }

      let parsed = JSON.parse(savedState);

      if (isLegacyState(parsed)) {
        parsed = migrateToV2(parsed);
        await StorageUtils.set(key, JSON.stringify(parsed));
      }

      const { sizingMode, autoSizedOnce, columns } = parsed as GridStateV2;

      // Filter out excluded columns (icon, checkbox, etc.) - they should never be in saved state
      let filteredColumns = columns.filter(
        (c: ColumnState) => !EXCLUDED_FROM_STATE.has(c.colId!),
      );

      // Merge any new columns (from definitions but not in saved state) as hidden
      filteredColumns = this.mergeNewColumnsAsHidden(filteredColumns, gridId);

      // Cache in memory for subsequent restores
      this.completeColumnState.set(gridId, filteredColumns);
      this.sizingModes.set(gridId, sizingMode);
      this.autoSizedOnceFlags.set(gridId, autoSizedOnce);

      const columnIds = filteredColumns.map((c: ColumnState) => c.colId!);
      this.allColumnIds.set(gridId, columnIds);

      const stateToApply = this.prepareStateToApply(
        filteredColumns,
        sizingMode,
        gridId,
      );
      gridApi.applyColumnState({
        state: stateToApply,
        applyOrder: true,
      });

      return { restored: true, sizingMode, autoSizedOnce };
    } catch (error) {
      console.error(
        `Failed to restore column state for grid ${gridId}:`,
        error,
      );
      return { restored: false, sizingMode: 'flex', autoSizedOnce: false };
    }
  }

  setupAutoSave(gridId: string, gridApi: GridApi): () => void {
    // Only save on user-initiated column moves, not programmatic reordering
    const handleColumnMoved = (event: any) => {
      // AG Grid columnMoved event 'source' property:
      // - 'uiColumnMoved': user dragged column header (save)
      // - 'gridOptionsChanged', 'api': programmatic (ignore)
      if (event?.source === 'uiColumnMoved') {
        this.saveColumnState(gridId, gridApi, true);
      }
    };

    const handleColumnResized = (event: any) => {
      // AG Grid columnResized event has a 'source' property:
      // - 'uiColumnDragged': user dragged column edge
      // - 'uiColumnResized': user double-clicked column edge
      // - 'autosizeColumns': programmatic autoSize
      // - 'sizeColumnsToFit': programmatic sizeColumnsToFit
      // - 'flex': flex columns recalculated (container resize)
      // - 'api': programmatic via API
      //
      // We only save on user-initiated resizes to avoid saving wrong widths
      // when the container is animating/resizing.
      const source = event?.source;
      const isUserInitiated =
        source === 'uiColumnDragged' || source === 'uiColumnResized';

      if (isUserInitiated) {
        this.saveColumnState(gridId, gridApi);
      }
    };

    const handleColumnVisible = () => {
      // Save immediately for visibility changes (infrequent user action)
      this.saveColumnState(gridId, gridApi, true);
    };

    gridApi.addEventListener('columnMoved', handleColumnMoved);
    gridApi.addEventListener('columnResized', handleColumnResized);
    gridApi.addEventListener('columnVisible', handleColumnVisible);

    return () => {
      if (!gridApi.isDestroyed()) {
        gridApi.removeEventListener('columnMoved', handleColumnMoved);
        gridApi.removeEventListener('columnResized', handleColumnResized);
        gridApi.removeEventListener('columnVisible', handleColumnVisible);
      }

      // Flush any pending debounced saves to storage before grid is destroyed.
      // The in-memory state is already updated, we just need to persist it.
      this.flushPendingSave(gridId);
    };
  }

  async clearColumnState(gridId: string): Promise<void> {
    try {
      const key = `grid-state-${gridId}`;
      await StorageUtils.remove(key);

      this.completeColumnState.delete(gridId);
      this.allColumnIds.delete(gridId);
      this.sizingModes.delete(gridId);
      this.autoSizedOnceFlags.delete(gridId);
      this.fixedWidthColumns.delete(gridId);
    } catch (error) {
      console.error(`Failed to clear column state for grid ${gridId}:`, error);
    }
  }

  async clearAllColumnStates(): Promise<void> {
    try {
      const allKeys = await StorageUtils.keys();
      const gridStateKeys = allKeys.filter((key) =>
        key.startsWith('grid-state-'),
      );

      await Promise.all(gridStateKeys.map((key) => StorageUtils.remove(key)));

      this.completeColumnState.clear();
      this.allColumnIds.clear();
      this.sizingModes.clear();
      this.autoSizedOnceFlags.clear();
      this.fixedWidthColumns.clear();
    } catch (error) {
      console.error('Failed to clear all column states:', error);
    }
  }

  async getColumnOrder(gridId: string): Promise<string[]> {
    const completeState = this.completeColumnState.get(gridId);
    if (completeState && completeState.length > 0) {
      return completeState
        .map((col: ColumnState) => col.colId!)
        .filter((id: string) => id !== 'drag-handle');
    }

    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);
      if (savedState) {
        const parsed = JSON.parse(savedState);
        const columns = isLegacyState(parsed)
          ? parsed
          : (parsed as GridStateV2).columns;
        return columns
          .map((col: ColumnState) => col.colId!)
          .filter((id: string) => id !== 'drag-handle');
      }
    } catch (error) {
      console.error(`Failed to get column order for grid ${gridId}:`, error);
    }

    return [];
  }

  /**
   * Gets the IDs of visible columns for a grid, in their current order.
   * Returns column IDs where hide !== true.
   */
  async getVisibleColumnIds(gridId: string): Promise<string[]> {
    const completeState = this.completeColumnState.get(gridId);
    if (completeState && completeState.length > 0) {
      return completeState
        .filter((col: ColumnState) => col.colId !== 'drag-handle' && !col.hide)
        .map((col: ColumnState) => col.colId!);
    }

    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);
      if (savedState) {
        const parsed = JSON.parse(savedState);
        const columns = isLegacyState(parsed)
          ? parsed
          : (parsed as GridStateV2).columns;
        return columns
          .filter(
            (col: ColumnState) => col.colId !== 'drag-handle' && !col.hide,
          )
          .map((col: ColumnState) => col.colId!);
      }
    } catch (error) {
      console.error(
        `Failed to get visible column IDs for grid ${gridId}:`,
        error,
      );
    }

    return [];
  }
}

export const columnStateService = ColumnStateService.getInstance();
