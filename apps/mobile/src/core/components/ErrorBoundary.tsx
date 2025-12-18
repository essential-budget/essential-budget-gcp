import React, { Component, ErrorInfo, ReactNode } from 'react';
import {
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonIcon,
  IonText,
} from '@ionic/react';
import { alertCircle, refresh, arrowBack } from 'ionicons/icons';
import { ApiErrorHandler } from '@/services/api/ApiErrorHandler';

// Session storage key to prevent infinite refresh loops
const CHUNK_ERROR_REFRESH_KEY = 'chunk_error_refresh_timestamp';
// Only auto-refresh if last refresh was more than 10 seconds ago
const MIN_REFRESH_INTERVAL_MS = 10000;

/**
 * Detects if an error is caused by a stale chunk reference after deployment.
 *
 * This happens when:
 * 1. A new frontend version is deployed with new chunk hashes
 * 2. Users still have the old main bundle in memory/cache
 * 3. The old bundle tries to load chunks that no longer exist
 * 4. Server returns HTML (404 page) instead of JavaScript
 */
function isChunkLoadError(error: Error): boolean {
  const message = error.message || '';
  const name = error.name || '';

  return (
    // Vite/ES modules error
    message.includes('Failed to fetch dynamically imported module') ||
    // Webpack-style chunk errors
    name === 'ChunkLoadError' ||
    message.includes('Loading chunk') ||
    message.includes('Loading CSS chunk') ||
    // MIME type mismatch (server returned HTML instead of JS)
    message.includes('MIME type') ||
    message.includes('text/html')
  );
}

/**
 * Checks if we should auto-refresh for a chunk load error.
 * Returns false if we already refreshed recently (prevents infinite loops).
 */
function shouldAutoRefreshForChunkError(): boolean {
  try {
    const lastRefresh = sessionStorage.getItem(CHUNK_ERROR_REFRESH_KEY);
    if (lastRefresh) {
      const elapsed = Date.now() - parseInt(lastRefresh, 10);
      if (elapsed < MIN_REFRESH_INTERVAL_MS) {
        console.warn(
          '[ErrorBoundary] Skipping auto-refresh - already refreshed',
          Math.round(elapsed / 1000),
          'seconds ago',
        );
        return false;
      }
    }
    return true;
  } catch {
    // sessionStorage might be unavailable in some contexts
    return true;
  }
}

/**
 * Performs a hard refresh to load the latest version of the app.
 */
function performHardRefresh(): void {
  try {
    // Mark that we're refreshing to prevent loops
    sessionStorage.setItem(CHUNK_ERROR_REFRESH_KEY, Date.now().toString());
  } catch {
    // Ignore sessionStorage errors
  }

  console.log('[ErrorBoundary] Performing hard refresh to load latest app version');

  // Use location.reload(true) for a hard refresh that bypasses cache
  // Note: The `true` parameter is deprecated but still works in most browsers
  // For modern browsers, this is equivalent to Ctrl+Shift+R
  window.location.reload();
}

interface Props {
  children: ReactNode;
  fallback?: (error: Error, retry: () => void) => ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  showGoBack?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  isChunkError: boolean;
}

/**
 * App-level Error Boundary
 *
 * Catches React errors and prevents white screen crashes.
 * Shows user-friendly error UI with retry and navigation options.
 */
export class ErrorBoundary extends Component<Props, State> {
  private errorHandler = new ApiErrorHandler();

  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    isChunkError: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    const chunkError = isChunkLoadError(error);

    return {
      hasError: true,
      error,
      errorInfo: null,
      isChunkError: chunkError,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);

    const chunkError = isChunkLoadError(error);

    // Auto-refresh for chunk load errors (stale deployment)
    if (chunkError && shouldAutoRefreshForChunkError()) {
      console.log('[ErrorBoundary] Detected stale chunk error, auto-refreshing...');
      performHardRefresh();
      return; // Don't update state, we're refreshing
    }

    // Update state with error info
    this.setState({
      error,
      errorInfo,
      isChunkError: chunkError,
    });

    // Call the onError callback if provided
    if (this.props.onError) {
      this.props.onError(error, errorInfo);
    }
  }

  private handleReset = () => {
    this.setState({
      hasError: false,
      error: null,
      errorInfo: null,
      isChunkError: false,
    });
  };

  private handleHardRefresh = () => {
    performHardRefresh();
  };

  private handleGoBack = () => {
    window.history.back();
    // Also reset error state after going back
    setTimeout(() => {
      this.handleReset();
    }, 100);
  };

  /**
   * Get user-friendly error message
   *
   * Uses ApiErrorHandler to sanitize errors for display
   */
  private getUserMessage(): string {
    if (!this.state.error) {
      return 'An unexpected error occurred.';
    }

    // Try to sanitize the error
    try {
      const sanitized = this.errorHandler.sanitize(this.state.error);
      return sanitized.message;
    } catch {
      // If sanitization fails, return a safe default
      return 'An unexpected error occurred. Please try again.';
    }
  }

  public render() {
    if (this.state.hasError) {
      // Use custom fallback if provided (but not for chunk errors - we handle those specially)
      if (this.props.fallback && !this.state.isChunkError) {
        return <>{this.props.fallback(this.state.error!, this.handleReset)}</>;
      }

      // Special UI for chunk load errors (stale deployment)
      if (this.state.isChunkError) {
        return (
          <IonContent>
            <div style={{ padding: '20px', maxWidth: '600px', margin: '40px auto' }}>
              <IonCard color="primary">
                <IonCardHeader>
                  <IonCardTitle>
                    <IonIcon
                      icon={refresh}
                      style={{ marginRight: '8px', verticalAlign: 'middle' }}
                    />
                    Update Available
                  </IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonText>
                    <p>
                      A new version of the app is available. Please refresh to get the latest
                      updates.
                    </p>
                  </IonText>

                  <div style={{ marginTop: '20px' }}>
                    <IonButton
                      onClick={this.handleHardRefresh}
                      color="light"
                      expand="block"
                      size="large"
                    >
                      <IonIcon icon={refresh} slot="start" />
                      Refresh Now
                    </IonButton>
                  </div>
                </IonCardContent>
              </IonCard>
            </div>
          </IonContent>
        );
      }

      // Default error UI
      return (
        <IonContent>
          <div style={{ padding: '20px', maxWidth: '600px', margin: '40px auto' }}>
            <IonCard color="danger">
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon
                    icon={alertCircle}
                    style={{ marginRight: '8px', verticalAlign: 'middle' }}
                  />
                  Something went wrong
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <IonText>
                  <p>{this.getUserMessage()}</p>
                </IonText>

                <div style={{ marginTop: '20px', display: 'flex', gap: '10px' }}>
                  <IonButton onClick={this.handleReset} color="light" expand="block">
                    <IonIcon icon={refresh} slot="start" />
                    Try Again
                  </IonButton>

                  {this.props.showGoBack !== false && (
                    <IonButton onClick={this.handleGoBack} color="light" expand="block">
                      <IonIcon icon={arrowBack} slot="start" />
                      Go Back
                    </IonButton>
                  )}
                </div>

                {process.env.NODE_ENV === 'development' && this.state.error && (
                  <details style={{ marginTop: '20px' }}>
                    <summary
                      style={{
                        cursor: 'pointer',
                        color: 'var(--ion-color-medium)',
                        userSelect: 'none',
                      }}
                    >
                      Developer Details
                    </summary>
                    <div
                      style={{
                        fontSize: '0.85em',
                        marginTop: '10px',
                        color: 'var(--ion-color-light)',
                      }}
                    >
                      <p>
                        <strong>Error:</strong> {this.state.error.message}
                      </p>
                      {this.state.error.stack && (
                        <pre
                          style={{
                            fontSize: '0.75em',
                            overflow: 'auto',
                            background: 'rgba(0,0,0,0.2)',
                            padding: '10px',
                            borderRadius: '4px',
                            marginTop: '10px',
                          }}
                        >
                          {this.state.error.stack}
                        </pre>
                      )}
                      {this.state.errorInfo && (
                        <pre
                          style={{
                            fontSize: '0.75em',
                            overflow: 'auto',
                            background: 'rgba(0,0,0,0.2)',
                            padding: '10px',
                            borderRadius: '4px',
                            marginTop: '10px',
                          }}
                        >
                          {this.state.errorInfo.componentStack}
                        </pre>
                      )}
                    </div>
                  </details>
                )}
              </IonCardContent>
            </IonCard>
          </div>
        </IonContent>
      );
    }

    return this.props.children;
  }
}
