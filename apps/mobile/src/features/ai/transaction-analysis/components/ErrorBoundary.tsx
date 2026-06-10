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
import { alertCircleOutline, refreshOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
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
    console.error('ErrorBoundary caught an error:', error, errorInfo);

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

  public render() {
    if (this.state.hasError) {
      // Use custom fallback if provided
      if (this.props.fallback) {
        return <>{this.props.fallback}</>;
      }

      // Default error UI
      return (
        <IonContent>
          <div style={{ padding: '20px', maxWidth: '600px', margin: '0 auto' }}>
            <IonCard color="danger">
              <IonCardHeader>
                <IonCardTitle>
                  <Icon
                    ionIcon={alertCircleOutline}
                    style={{ marginRight: '8px' }}
                  />
                  Something went wrong
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <IonText>
                  <p>
                    An unexpected error occurred while processing your request.
                  </p>
                  {this.state.error && (
                    <p
                      style={{
                        fontFamily: 'monospace',
                        fontSize: '0.9em',
                        marginTop: '10px',
                      }}
                    >
                      {this.state.error.message}
                    </p>
                  )}
                </IonText>

                <IonButton
                  onClick={this.handleReset}
                  color="light"
                  style={{ marginTop: '20px' }}
                >
                  <Icon ionIcon={refreshOutline} slot="start" />
                  Try Again
                </IonButton>

                {process.env.NODE_ENV === 'development' &&
                  this.state.errorInfo && (
                    <details style={{ marginTop: '20px' }}>
                      <summary
                        style={{
                          cursor: 'pointer',
                          color: 'var(--ion-color-medium)',
                        }}
                      >
                        Developer Details
                      </summary>
                      <pre
                        style={{
                          fontSize: '0.75em',
                          overflow: 'auto',
                          background: 'rgba(0,0,0,0.1)',
                          padding: '10px',
                          borderRadius: '4px',
                          marginTop: '10px',
                        }}
                      >
                        {this.state.errorInfo.componentStack}
                      </pre>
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
