import { createRoot } from 'react-dom/client';
import App from './core/features/app/App';
import { setupIonicReact } from '@ionic/react';
import {
  ModuleRegistry,
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  InfiniteRowModelModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  RenderApiModule,
  RowStyleModule,
  EventApiModule,
} from 'ag-grid-community';
import './main.scss';

const container = document.getElementById('root');
const root = createRoot(container!);

// Register only the AG-Grid modules we actually use to minimize bundle size
// ClientSideRowModelModule: Default row model for most grids
// ClientSideRowModelApiModule: For client-side row model API methods (resetRowHeights)
// InfiniteRowModelModule: For infinite scrolling (HistoryPage)
// CellStyleModule: For cellStyle property in column definitions
// RowDragModule: For manual row reordering
// RowSelectionModule: For single row selection
// ColumnApiModule: For column state management (getColumnState, applyColumnState)
// RenderApiModule: For rendering methods (refreshCells, refreshHeader)
// RowStyleModule: For row styling (getRowClass, getRowHeight)
// EventApiModule: For event listeners (addEventListener)
ModuleRegistry.registerModules([
  ClientSideRowModelModule,
  ClientSideRowModelApiModule,
  InfiniteRowModelModule,
  CellStyleModule,
  RowDragModule,
  RowSelectionModule,
  ColumnApiModule,
  RenderApiModule,
  RowStyleModule,
  EventApiModule,
]);

// Ensure the same CSS on iPhone, Android and Desktop
setupIonicReact({
  mode: 'md',
});

root.render(
  // <React.StrictMode>
  <App />,
  // </React.StrictMode>,
);
