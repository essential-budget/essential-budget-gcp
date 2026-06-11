import { createRoot } from 'react-dom/client';
import App from './core/features/app/App';
import { setupIonicReact } from '@ionic/react';
import { ErrorBoundary } from './core/components/ErrorBoundary';
import { ApiErrorRepository } from './core/features/error-logging/repositories/ApiErrorRepository';
import type { ErrorInfo } from 'react';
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

// AG Grid module registration moved to
// core/components/DataGrid/registerAgGridModules.ts (imported by DataGrid)
// so the grid bundle and its CSS load with the lazy budget pages instead of
// blocking first paint (finding F-H2).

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
