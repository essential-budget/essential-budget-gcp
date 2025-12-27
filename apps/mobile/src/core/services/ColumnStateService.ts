import { GridApi, ColumnState } from 'ag-grid-community';
import { StorageUtils } from '@/core/utils/StorageUtils';

export type GridSizingMode = 'flex' | 'autoSize';

interface GridStateV2 {
  version: 2;
  sizingMode: GridSizingMode;
  autoSizedOnce: boolean;
  columns: ColumnState[];
  freezeActionsColumn?: boolean; // Added in v2.1 - defaults to false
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
  freezeActionsColumn: boolean;
}

export class ColumnStateService {
  private static instance: ColumnStateService;
  private pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
  private completeColumnState = new Map<string, ColumnState[]>();
  private allColumnIds = new Map<string, string[]>();
  private flexColumnIds = new Map<string, Set<string>>();
  private sizingModes = new Map<string, GridSizingMode>();
  private autoSizedOnceFlags = new Map<string, boolean>();
  private freezeActionsFlags = new Map<string, boolean>();

  private constructor() {}

  static getInstance(): ColumnStateService {
    if (!ColumnStateService.instance) {
      ColumnStateService.instance = new ColumnStateService();
    }
    return ColumnStateService.instance;
  }

  registerColumnDefs(gridId: string, columnDefs: { flex?: number | null; colId?: string }[]): void {
    const flexCols = new Set<string>();
    columnDefs.forEach(col => {
      if (col.flex === 1 && col.colId) {
        flexCols.add(col.colId);
      }
    });
    this.flexColumnIds.set(gridId, flexCols);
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

  getFreezeActionsColumn(gridId: string): boolean {
    return this.freezeActionsFlags.get(gridId) ?? false;
  }

  async setFreezeActionsColumn(gridId: string, value: boolean, gridApi: GridApi): Promise<void> {
    this.freezeActionsFlags.set(gridId, value);
    await this.saveColumnState(gridId, gridApi);
  }

  async setSizingMode(gridId: string, mode: GridSizingMode, gridApi: GridApi): Promise<void> {
    this.sizingModes.set(gridId, mode);

    if (mode === 'flex') {
      this.autoSizedOnceFlags.set(gridId, false);
    }

    await this.saveColumnState(gridId, gridApi);
  }

  async saveColumnState(gridId: string, gridApi: GridApi): Promise<void> {
    const pending = this.pendingSaves.get(gridId);
    if (pending) {
      clearTimeout(pending);
    }

    const timeoutId = setTimeout(async () => {
      try {
        if (gridApi.isDestroyed()) {
          this.pendingSaves.delete(gridId);
          return;
        }

        const visibleState = gridApi.getColumnState();
        if (!visibleState) {
          this.pendingSaves.delete(gridId);
          return;
        }

        const sizingMode = this.sizingModes.get(gridId) ?? 'flex';
        const shouldRememberWidths = sizingMode === 'autoSize';
        const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();

        const stateToSave = visibleState.map(col => {
          // Pinned columns should never have flex (they auto-size)
          const isPinned = col.pinned === 'left' || col.pinned === 'right';

          if (isPinned) {
            // Pinned columns: strip width and flex, let them auto-size to content
            const { width: _width, flex: _flex, ...restOfCol } = col;
            return restOfCol;
          } else if (!shouldRememberWidths) {
            const { width: _width, ...restOfCol } = col;
            return restOfCol;
          } else if (flexCols.has(col.colId!)) {
            const { width: _width, ...restOfCol } = col;
            return { ...restOfCol, flex: 1 };
          }
          return col;
        });

        const previousComplete = this.completeColumnState.get(gridId) || stateToSave;
        const visibleIds = new Set(stateToSave.map(col => col.colId));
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
              const nextIndex = newCompleteState.findIndex(c => c.colId === nextCol.colId);
              if (nextIndex !== -1) {
                insertIndex = nextIndex;
                break;
              }
            }

            if (insertIndex === newCompleteState.length) {
              for (let i = prevIndex - 1; i >= 0; i--) {
                const beforeCol = previousComplete[i];
                const beforeIndex = newCompleteState.findIndex(c => c.colId === beforeCol.colId);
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

        const allColumnIds = newCompleteState.map(col => col.colId!);
        this.allColumnIds.set(gridId, allColumnIds);
        this.completeColumnState.set(gridId, newCompleteState);

        const stateV2: GridStateV2 = {
          version: 2,
          sizingMode,
          autoSizedOnce: this.autoSizedOnceFlags.get(gridId) ?? false,
          columns: newCompleteState,
          freezeActionsColumn: this.freezeActionsFlags.get(gridId) ?? false,
        };

        const key = `grid-state-${gridId}`;
        await StorageUtils.set(key, JSON.stringify(stateV2));

        this.pendingSaves.delete(gridId);
      } catch (error) {
        console.error(`Failed to save column state for grid ${gridId}:`, error);
      }
    }, 300);

    this.pendingSaves.set(gridId, timeoutId);
  }

  async restoreColumnState(gridId: string, gridApi: GridApi): Promise<RestoreResult> {
    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);

      if (!savedState) {
        return { restored: false, sizingMode: 'flex', autoSizedOnce: false, freezeActionsColumn: false };
      }

      let parsed = JSON.parse(savedState);

      if (isLegacyState(parsed)) {
        parsed = migrateToV2(parsed);
        await StorageUtils.set(key, JSON.stringify(parsed));
      }

      const { sizingMode, autoSizedOnce, columns, freezeActionsColumn } = parsed as GridStateV2;

      this.completeColumnState.set(gridId, columns);
      this.sizingModes.set(gridId, sizingMode);
      this.autoSizedOnceFlags.set(gridId, autoSizedOnce);
      this.freezeActionsFlags.set(gridId, freezeActionsColumn ?? false);

      const columnIds = columns.map((c: ColumnState) => c.colId!);
      this.allColumnIds.set(gridId, columnIds);

      const shouldRememberWidths = sizingMode === 'autoSize';
      const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();
      const shouldFreezeActions = freezeActionsColumn ?? false;

      const stateToApply = columns.map((col: ColumnState) => {
        const { hide: _hide, flex: _flex, ...restOfCol } = col;
        // Check if column is pinned OR should be pinned (actions column with freeze enabled)
        const isPinned = col.pinned === 'left' || col.pinned === 'right';
        const isActionsColumn = col.colId?.toLowerCase().includes('action') ||
                                col.colId?.toLowerCase() === 'open-button';
        const shouldBePinned = isPinned || (shouldFreezeActions && isActionsColumn);

        if (shouldBePinned) {
          // Pinned columns: no width, no flex - let them auto-size to content
          // Also ensure pinned is set correctly
          const { width: _width, ...withoutWidth } = restOfCol;
          return {
            ...withoutWidth,
            pinned: shouldFreezeActions && isActionsColumn ? 'right' : col.pinned
          };
        } else if (!shouldRememberWidths) {
          // Flex mode: remove width, add flex for flex columns
          const { width: _width, ...withoutWidth } = restOfCol;
          if (flexCols.has(col.colId!)) {
            return { ...withoutWidth, flex: 1 };
          }
          return withoutWidth;
        } else if (flexCols.has(col.colId!)) {
          // Auto-size mode with flex column: use flex instead of width
          const { width: _width, ...withoutWidth } = restOfCol;
          return { ...withoutWidth, flex: 1 };
        }
        return restOfCol;
      });

      gridApi.applyColumnState({
        state: stateToApply,
        applyOrder: true,
      });

      return { restored: true, sizingMode, autoSizedOnce, freezeActionsColumn: freezeActionsColumn ?? false };
    } catch (error) {
      console.error(`Failed to restore column state for grid ${gridId}:`, error);
      return { restored: false, sizingMode: 'flex', autoSizedOnce: false, freezeActionsColumn: false };
    }
  }

  setupAutoSave(gridId: string, gridApi: GridApi): () => void {
    const handleColumnChange = () => {
      this.saveColumnState(gridId, gridApi);
    };

    gridApi.addEventListener('columnMoved', handleColumnChange);
    gridApi.addEventListener('columnResized', handleColumnChange);
    gridApi.addEventListener('columnVisible', handleColumnChange);

    return () => {
      if (!gridApi.isDestroyed()) {
        gridApi.removeEventListener('columnMoved', handleColumnChange);
        gridApi.removeEventListener('columnResized', handleColumnChange);
        gridApi.removeEventListener('columnVisible', handleColumnChange);
      }

      const pending = this.pendingSaves.get(gridId);
      if (pending) {
        clearTimeout(pending);
        this.pendingSaves.delete(gridId);
      }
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
      this.freezeActionsFlags.delete(gridId);
    } catch (error) {
      console.error(`Failed to clear column state for grid ${gridId}:`, error);
    }
  }

  async clearAllColumnStates(): Promise<void> {
    try {
      const allKeys = await StorageUtils.keys();
      const gridStateKeys = allKeys.filter(key => key.startsWith('grid-state-'));

      await Promise.all(gridStateKeys.map(key => StorageUtils.remove(key)));

      this.completeColumnState.clear();
      this.allColumnIds.clear();
      this.sizingModes.clear();
      this.autoSizedOnceFlags.clear();
      this.freezeActionsFlags.clear();

      console.log(`Cleared ${gridStateKeys.length} saved grid column states`);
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
        const columns = isLegacyState(parsed) ? parsed : (parsed as GridStateV2).columns;
        return columns
          .map((col: ColumnState) => col.colId!)
          .filter((id: string) => id !== 'drag-handle');
      }
    } catch (error) {
      console.error(`Failed to get column order for grid ${gridId}:`, error);
    }

    return [];
  }
}

export const columnStateService = ColumnStateService.getInstance();
