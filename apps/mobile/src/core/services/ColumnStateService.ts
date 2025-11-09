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

  private constructor() {}

  static getInstance(): ColumnStateService {
    if (!ColumnStateService.instance) {
      ColumnStateService.instance = new ColumnStateService();
    }
    return ColumnStateService.instance;
  }

  /**
   * Registers column definitions to identify flex columns
   */
  registerColumnDefs(gridId: string, columnDefs: any[]): void {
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
        // Get the current visible column state
        const visibleState = gridApi.getColumnState();

        // Get flex column IDs for this grid
        const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();

        // Remove width from flex columns before saving and preserve flex property
        const stateToSave = visibleState.map(col => {
          if (flexCols.has(col.colId)) {
            // Remove width property for flex columns and ensure flex is set
            const { width, ...restOfCol } = col;
            return { ...restOfCol, flex: 1 };
          }
          return col;
        });
        
        // Get the previously saved complete state
        const previousComplete = this.completeColumnState.get(gridId) || stateToSave;

        // Build a map of current visible columns with their latest state
        const visibleMap = new Map(stateToSave.map(col => [col.colId, col]));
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

      // Get flex column IDs for this grid
      const flexCols = this.flexColumnIds.get(gridId) || new Set<string>();

      // Remove hide and width (for flex columns) properties from state before applying
      // AG Grid will use current visibility, we just want to restore order and widths (except for flex columns)
      const stateWithoutHide = state.map((col: any) => {
        const { hide, ...restOfCol } = col;
        // Also remove width for flex columns and restore flex property
        if (flexCols.has(col.colId)) {
          const { width, ...withoutWidth } = restOfCol;
          return { ...withoutWidth, flex: 1 };
        }
        return restOfCol;
      });

      // Apply the saved state without hide flags
      gridApi.applyColumnState({
        state: stateWithoutHide,
        applyOrder: true,
      });

      // If there are flex columns, trigger a resize to ensure they fill available space
      if (flexCols.size > 0) {
        // Use setTimeout to ensure grid is fully rendered before sizing
        setTimeout(() => {
          try {
            if (!gridApi.isDestroyed()) {
              gridApi.sizeColumnsToFit();
            }
          } catch (error) {
            console.debug(`[ColumnStateService] Error sizing columns after restore:`, error);
          }
        }, 0);
      }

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