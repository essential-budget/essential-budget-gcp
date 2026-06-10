import React, { Component, ErrorInfo, ReactNode } from 'react';
import {
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonButton,
  IonText,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import {
  alertCircleOutline,
  refreshOutline,
  arrowBackOutline,
} from 'ionicons/icons';
import { ApiErrorHandler } from '@eb-app/sse-client';

/**
 * Detects if an error is caused by a stale chunk reference after deployment.
 *
 * This happens when:
 * 1. A new frontend version is deployed with new chunk hashes
 * 2. Users still have the old main bundle in memory/cache
 * 3. The old bundle tries to load chunks that no longer exist
 * 4. Server returns HTML (404 page) instead of JavaScript
 *
 * LAYERED ERROR HANDLING:
 * Primary: Global handler in index.html catches vite:preloadError, unhandledrejection, and script errors
 * Fallback: This ErrorBoundary catches errors that slip through and auto-refreshes
 * The global handler is more reliable because it runs BEFORE React's render cycle.
 */
function isChunkLoadError(error: Error | any): boolean {
  // Defensive coding to handle non-Error objects
  const message = (error?.message || '').toLowerCase();
  const name = (error?.name || '').toLowerCase();
  const stack = (error?.stack || '').toLowerCase();
  const stringified = (error?.toString() || '').toLowerCase();

  // Common patterns for chunk loading failures
  const patterns = [
    'failed to fetch dynamically imported module',
    'importing a module script failed',
    'missing: failed to fetch',
    'error loading dynamically imported module',
    'chunkloaderror',
    'loading chunk',
    'loading css chunk',
    'mime type',
    'text/html',
  ];

  return patterns.some(
    (pattern) =>
      message.includes(pattern) ||
      name.includes(pattern) ||
      stack.includes(pattern) ||
      stringified.includes(pattern),
  );
}

/**
 * Checks if we should auto-refresh for a chunk load error.
 * Returns false if we already refreshed (indicated by URL param) to prevent infinite loops.
 */
function shouldAutoRefreshForChunkError(): boolean {
  try {
    // Check if we've already tried to refresh
    const url = new URL(window.location.href);
    if (url.searchParams.has('force_refresh')) {
      console.warn(
        '[ErrorBoundary] Skipping auto-refresh - already refreshed once',
      );
      return false;
    }
    return true;
  } catch (e) {
    console.warn('[ErrorBoundary] Error parsing URL, allowing refresh', e);
    return true;
  }
}

/**
 * Performs a hard refresh to load the latest version of the app.
 * Adds a query parameter to bypass cache and prevent loops.
 */
function performHardRefresh(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('force_refresh', Date.now().toString());
    window.location.href = url.toString();
  } catch (e) {
    console.error('[ErrorBoundary] Failed to construct refresh URL', e);
    // Fallback if URL construction fails
    (window.location as any).reload(true);
  }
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
    const chunkError = isChunkLoadError(error);
    const shouldRefresh = shouldAutoRefreshForChunkError();

    console.error('[ErrorBoundary] Caught error:', error);

    // Auto-refresh for chunk load errors (stale deployment)
    if (chunkError && shouldRefresh) {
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
            <div
              style={{
                padding: '20px',
                maxWidth: '600px',
                margin: '40px auto',
              }}
            >
              <IonCard color="primary">
                <IonCardHeader>
                  <IonCardTitle>
                    <Icon
                      ionIcon={refreshOutline}
                      style={{ marginRight: '8px', verticalAlign: 'middle' }}
                    />
                    Update Available
                  </IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonText>
                    <p>
                      A new version of the app is available. Please refresh to
                      get the latest updates.
                    </p>
                  </IonText>

                  <div style={{ marginTop: '20px' }}>
                    <IonButton
                      onClick={this.handleHardRefresh}
                      color="light"
                      expand="block"
                      size="large"
                    >
                      <Icon ionIcon={refreshOutline} slot="start" />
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
          <div
            style={{ padding: '20px', maxWidth: '600px', margin: '40px auto' }}
          >
            <IonCard color="danger">
              <IonCardHeader>
                <IonCardTitle>
                  <Icon
                    ionIcon={alertCircleOutline}
                    style={{ marginRight: '8px', verticalAlign: 'middle' }}
                  />
                  Something went wrong
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <IonText>
                  <p>{this.getUserMessage()}</p>
                </IonText>

                <div
                  style={{ marginTop: '20px', display: 'flex', gap: '10px' }}
                >
                  <IonButton
                    onClick={this.handleReset}
                    color="light"
                    expand="block"
                  >
                    <Icon ionIcon={refreshOutline} slot="start" />
                    Try Again
                  </IonButton>

                  {this.props.showGoBack !== false && (
                    <IonButton
                      onClick={this.handleGoBack}
                      color="light"
                      expand="block"
                    >
                      <Icon ionIcon={arrowBackOutline} slot="start" />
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
