import { GridApi } from 'ag-grid-community';
import { StorageUtils } from '@/core/utils/StorageUtils';

export class ColumnStateService {
  private static instance: ColumnStateService;
  private pendingSaves = new Map<string, ReturnType<typeof setTimeout>>();
  // Track complete column list including hidden columns
  private completeColumnState = new Map<string, any[]>();
  // Track all column IDs from initial load
  private allColumnIds = new Map<string, string[]>();
  // Track flex column IDs (columns with flex: 1 that should not save/restore width)
  private flexColumnIds = new Map<string, Set<string>>();
  // Track whether each grid should remember column widths
  private rememberColumnWidths = new Map<string, boolean>();

  private constructor() {}

  static getInstance(): ColumnStateService {
    if (!ColumnStateService.instance) {
      ColumnStateService.instance = new ColumnStateService();
    }
    return ColumnStateService.instance;
  }

  /**
   * Registers column definitions to identify flex columns and remember width setting
   */
  registerColumnDefs(gridId: string, columnDefs: any[], rememberWidths: boolean = false): void {
    // Store the rememberColumnWidths setting for this grid
    this.rememberColumnWidths.set(gridId, rememberWidths);

    const flexCols = new Set<string>();
    columnDefs.forEach(col => {
      if (col.flex === 1 && col.colId) {
        flexCols.add(col.colId);
      }
    });
    this.flexColumnIds.set(gridId, flexCols);
  }

  /**
   * Saves the current column state to storage
   * Always saves column ORDER, only saves column WIDTHS when rememberColumnWidths is enabled
   * Debounced to avoid excessive saves during rapid changes
   */
  async saveColumnState(gridId: string, gridApi: GridApi): Promise<void> {
    // Clear any pending save for this grid
    const pending = this.pendingSaves.get(gridId);
    if (pending) {
      clearTimeout(pending);
    }

    // Debounce the save operation
    const timeoutId = setTimeout(async () => {
      try {
        // Check if grid is still valid (may have been destroyed during debounce)
        if (gridApi.isDestroyed()) {
          this.pendingSaves.delete(gridId);
          return;
        }

        // Get the current visible column state
        const visibleState = gridApi.getColumnState();

        // Guard against undefined return (can happen during grid teardown)
        if (!visibleState) {
          this.pendingSaves.delete(gridId);
          return;
        }

        // Check if we should remember column widths for this grid
        const shouldRememberWidths = this.rememberColumnWidths.get(gridId) ?? false;

        // Get flex column IDs for this grid
        const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();

        // Process column state based on rememberWidths setting
        const stateToSave = visibleState.map(col => {
          if (!shouldRememberWidths) {
            // Strip ALL widths when not remembering - only preserve order
            const { width: _width, ...restOfCol } = col;
            return restOfCol;
          } else if (flexCols.has(col.colId)) {
            // Only strip width from flex columns when remembering widths
            const { width: _width, ...restOfCol } = col;
            return { ...restOfCol, flex: 1 };
          }
          return col;
        });
        
        // Get the previously saved complete state
        const previousComplete = this.completeColumnState.get(gridId) || stateToSave;

        // Build a set of current visible column IDs
        const visibleIds = new Set(stateToSave.map(col => col.colId));
        
        // Build the new complete state preserving current visible order
        const newCompleteState: any[] = [];
        const processedIds = new Set<string>();

        // First, add all visible columns in their current order (respecting user reordering)
        for (const col of stateToSave) {
          newCompleteState.push(col);
          processedIds.add(col.colId);
        }
        
        // Then, add hidden columns in their relative positions from the previous state
        for (const prevCol of previousComplete) {
          if (!visibleIds.has(prevCol.colId) && !processedIds.has(prevCol.colId)) {
            // This column is hidden, preserve it with hide flag
            // Find the best position to insert it based on surrounding columns
            let insertIndex = newCompleteState.length;
            const prevIndex = previousComplete.indexOf(prevCol);
            
            // Look for the nearest visible column that comes after this hidden column
            for (let i = prevIndex + 1; i < previousComplete.length; i++) {
              const nextCol = previousComplete[i];
              const nextIndex = newCompleteState.findIndex(c => c.colId === nextCol.colId);
              if (nextIndex !== -1) {
                insertIndex = nextIndex;
                break;
              }
            }
            
            // If we didn't find one after, look for one before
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
            processedIds.add(prevCol.colId);
          }
        }
        
        // Update our known column IDs with the new order
        const allColumnIds = newCompleteState.map(col => col.colId);
        this.allColumnIds.set(gridId, allColumnIds);
        
        // Store the complete state
        this.completeColumnState.set(gridId, newCompleteState);

        // Save to Capacitor Preferences as a single item
        const key = `grid-state-${gridId}`;
        await StorageUtils.set(key, JSON.stringify(newCompleteState));

        this.pendingSaves.delete(gridId);
      } catch (error) {
        console.error(`Failed to save column state for grid ${gridId}:`, error);
      }
    }, 300); // 300ms debounce

    this.pendingSaves.set(gridId, timeoutId);
  }

  /**
   * Restores column state from storage
   * Always restores column ORDER, only restores column WIDTHS when rememberColumnWidths is enabled
   */
  async restoreColumnState(gridId: string, gridApi: GridApi): Promise<boolean> {
    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);

      if (!savedState) {
        return false; // No saved state
      }

      const state = JSON.parse(savedState);

      // Store the complete state for future use
      this.completeColumnState.set(gridId, state);

      // Initialize known column IDs from saved state
      const columnIds = state.map((c: any) => c.colId);
      this.allColumnIds.set(gridId, columnIds);

      // Check if we should remember column widths for this grid
      const shouldRememberWidths = this.rememberColumnWidths.get(gridId) ?? false;

      // Get flex column IDs for this grid
      const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();

      // Process state based on rememberWidths setting
      const stateToApply = state.map((col: any) => {
        const { hide: _hide, ...restOfCol } = col;

        if (!shouldRememberWidths) {
          // Strip ALL widths when not remembering - only restore order
          const { width: _width, ...withoutWidth } = restOfCol;
          return withoutWidth;
        } else if (flexCols.has(col.colId)) {
          // Only strip width for flex columns when remembering widths
          const { width: _width, ...withoutWidth } = restOfCol;
          return { ...withoutWidth, flex: 1 };
        }
        return restOfCol;
      });

      // Apply the saved state (always apply order, widths depend on setting)
      gridApi.applyColumnState({
        state: stateToApply,
        applyOrder: true,
      });

      return true; // State was restored
    } catch (error) {
      console.error(`Failed to restore column state for grid ${gridId}:`, error);
      return false;
    }
  }

  /**
   * Sets up event listeners for automatic column state saving
   */
  setupAutoSave(gridId: string, gridApi: GridApi): () => void {
    const handleColumnChange = () => {
      this.saveColumnState(gridId, gridApi);
    };

    gridApi.addEventListener('columnMoved', handleColumnChange);
    gridApi.addEventListener('columnResized', handleColumnChange);
    gridApi.addEventListener('columnVisible', handleColumnChange);

    // Return cleanup function
    return () => {
      // Check if grid is destroyed before removing listeners
      if (!gridApi.isDestroyed()) {
        gridApi.removeEventListener('columnMoved', handleColumnChange);
        gridApi.removeEventListener('columnResized', handleColumnChange);
        gridApi.removeEventListener('columnVisible', handleColumnChange);
      }

      // Clear any pending saves
      const pending = this.pendingSaves.get(gridId);
      if (pending) {
        clearTimeout(pending);
        this.pendingSaves.delete(gridId);
      }
    };
  }

  /**
   * Clears saved column state for a grid
   */
  async clearColumnState(gridId: string): Promise<void> {
    try {
      const key = `grid-state-${gridId}`;
      await StorageUtils.remove(key);
    } catch (error) {
      console.error(`Failed to clear column state for grid ${gridId}:`, error);
    }
  }

  /**
   * Clears all saved column states for all grids
   */
  async clearAllColumnStates(): Promise<void> {
    try {
      // Get all keys from storage and filter for grid state keys
      const allKeys = await StorageUtils.keys();
      const gridStateKeys = allKeys.filter(key => key.startsWith('grid-state-'));

      // Clear each grid state
      await Promise.all(gridStateKeys.map(key => StorageUtils.remove(key)));

      // Clear in-memory state
      this.completeColumnState.clear();
      this.allColumnIds.clear();

      console.log(`Cleared ${gridStateKeys.length} saved grid column states`);
    } catch (error) {
      console.error('Failed to clear all column states:', error);
    }
  }

  /**
   * Clears all saved column WIDTHS from storage while preserving column ORDER.
   * Used when user disables the "Remember Column Widths" setting.
   * This allows immediate effect without page refresh.
   */
  async clearAllColumnWidths(): Promise<void> {
    try {
      // Get all keys from storage and filter for grid state keys
      const allKeys = await StorageUtils.keys();
      const gridStateKeys = allKeys.filter(key => key.startsWith('grid-state-'));

      // Process each grid state - strip widths but keep order
      await Promise.all(gridStateKeys.map(async (key) => {
        const savedState = await StorageUtils.get(key);
        if (savedState) {
          const state = JSON.parse(savedState);
          // Strip width from all columns, keep everything else (order, hide, pinned, etc.)
          const stateWithoutWidths = state.map((col: any) => {
            const { width: _width, ...restOfCol } = col;
            return restOfCol;
          });
          await StorageUtils.set(key, JSON.stringify(stateWithoutWidths));
        }
      }));

      // Update in-memory state as well
      for (const [gridId, state] of this.completeColumnState.entries()) {
        const stateWithoutWidths = state.map((col: any) => {
          const { width: _width, ...restOfCol } = col;
          return restOfCol;
        });
        this.completeColumnState.set(gridId, stateWithoutWidths);
      }

      console.log(`Cleared column widths from ${gridStateKeys.length} saved grid states`);
    } catch (error) {
      console.error('Failed to clear column widths:', error);
    }
  }

  /**
   * Gets the column order for a grid
   */
  async getColumnOrder(gridId: string): Promise<string[]> {
    // First try to get from our in-memory complete state (most up-to-date)
    const completeState = this.completeColumnState.get(gridId);
    if (completeState && completeState.length > 0) {
      return completeState
        .map((col: any) => col.colId)
        .filter((id: string) => id !== 'drag-handle');
    }
    
    // Fall back to saved state in Capacitor Preferences
    try {
      const key = `grid-state-${gridId}`;
      const savedState = await StorageUtils.get(key);
      if (savedState) {
        const state = JSON.parse(savedState);
        return state
          .map((col: any) => col.colId)
          .filter((id: string) => id !== 'drag-handle');
      }
    } catch (error) {
      console.error(`Failed to get column order for grid ${gridId}:`, error);
    }

    return [];
  }
}

export const columnStateService = ColumnStateService.getInstance();