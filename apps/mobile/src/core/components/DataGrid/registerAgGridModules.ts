import {
  ModuleRegistry,
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  InfiniteRowModelModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  ColumnAutoSizeModule,
  RenderApiModule,
  RowApiModule,
  RowStyleModule,
  EventApiModule,
  ValidationModule,
  ScrollApiModule,
} from 'ag-grid-community';

/**
 * Registers the AG Grid modules the app uses.
 *
 * Lives here (imported statically by DataGrid.tsx) instead of main.tsx so
 * AG Grid's 673 KB JS + 239 KB render-blocking CSS load with the lazy budget
 * pages, not before first paint (finding F-H2). Grids only render inside
 * lazy routes, so registration still always precedes the first grid render.
 *
 * Register only the modules we actually use to minimize bundle size:
 * - ClientSideRowModelModule: Default row model for most grids
 * - ClientSideRowModelApiModule: For client-side row model API methods (resetRowHeights)
 * - InfiniteRowModelModule: For infinite scrolling (HistoryPage)
 * - CellStyleModule: For cellStyle property in column definitions
 * - RowDragModule: For manual row reordering
 * - RowSelectionModule: For single row selection
 * - ColumnApiModule: For column state management (getColumnState, applyColumnState)
 * - ColumnAutoSizeModule: For auto-sizing columns (sizeColumnsToFit)
 * - RenderApiModule: For rendering methods (refreshCells, refreshHeader)
 * - RowApiModule: For row node access (getRowNode)
 * - RowStyleModule: For row styling (getRowClass, getRowHeight)
 * - EventApiModule: For event listeners (addEventListener)
 * - ScrollApiModule: For scroll methods (ensureNodeVisible)
 * - ValidationModule: Only in development for detailed error messages
 */
const modules = [
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  InfiniteRowModelModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  ColumnAutoSizeModule,
  RenderApiModule,
  RowApiModule,
  RowStyleModule,
  EventApiModule,
  ScrollApiModule,
];

if (import.meta.env.DEV) {
  modules.push(ValidationModule);
}

ModuleRegistry.registerModules(modules);
