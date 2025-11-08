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
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);

    // Update state with error info
    this.setState({
      error,
      errorInfo,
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
    });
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
      // Use custom fallback if provided
      if (this.props.fallback) {
        return <>{this.props.fallback(this.state.error!, this.handleReset)}</>;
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
