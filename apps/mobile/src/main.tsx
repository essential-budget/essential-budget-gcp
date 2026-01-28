import { createRoot } from 'react-dom/client';
import App from './core/features/app/App';
import { setupIonicReact } from '@ionic/react';
import { ErrorBoundary } from './core/components/ErrorBoundary';
import { ApiErrorRepository } from './core/features/error-logging/repositories/ApiErrorRepository';
import type { ErrorInfo } from 'react';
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
import './main.scss';

// Suppress known benign Ionic warning when using onClick for tab navigation
// instead of href (to avoid URL showing in browser status bar on hover)
const originalConsoleError = console.error;
console.error = (...args: unknown[]) => {
  const message = args[0];
  if (
    typeof message === 'string' &&
    message.includes('[ion-tabs]') &&
    message.includes('does not exist')
  ) {
    return;
  }
  originalConsoleError.apply(console, args);
};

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
// ColumnAutoSizeModule: For auto-sizing columns (sizeColumnsToFit)
// RenderApiModule: For rendering methods (refreshCells, refreshHeader)
// RowApiModule: For row node access (getRowNode)
// RowStyleModule: For row styling (getRowClass, getRowHeight)
// EventApiModule: For event listeners (addEventListener)
// ScrollApiModule: For scroll methods (ensureNodeVisible)
// ValidationModule: Only in development for detailed error messages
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

// Add ValidationModule only in development
if (import.meta.env.DEV) {
  modules.push(ValidationModule);
}

ModuleRegistry.registerModules(modules);

// Ensure the same CSS on iPhone, Android and Desktop
setupIonicReact({
  mode: 'md',
});

// Create error repository for logging app-level errors
const errorRepository = new ApiErrorRepository();

// Handler for app-level errors caught by ErrorBoundary
const handleError = (error: Error, errorInfo: ErrorInfo) => {
  // Augment error with React component stack
  const augmentedError = error as Error & { componentStack?: string };
  augmentedError.componentStack = errorInfo.componentStack || undefined;

  // Log to backend (fire-and-forget, won't block UI)
  errorRepository.logError(augmentedError, {
    operation: 'render',
    entity: 'App',
    data: {
      componentStack: errorInfo.componentStack || undefined,
      url: window.location.href,
    },
  });
};

root.render(
  // Note: StrictMode disabled - causes double effect invocation that breaks SSE connections in E2E tests
  // Enable for local development debugging if needed: wrap with <StrictMode>...</StrictMode>
  <ErrorBoundary onError={handleError}>
    <App />
  </ErrorBoundary>,
);
