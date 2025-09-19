import React from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonIcon,
  IonText,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import {
  warningOutline,
  refreshCircleOutline,
  informationCircle,
  checkmarkCircle,
} from 'ionicons/icons';

export interface AIErrorInfo {
  title: string;
  message: string;
  isRetryable: boolean;
  originalError?: string;
}

interface AIErrorModalProps {
  error: AIErrorInfo | null;
  onDismiss: () => void;
  onRetry: () => void;
  onUseManual?: () => void;
  isPremium?: boolean;
  mode?: 'budget' | 'accounts' | 'planner';
}

export const AIErrorModal: React.FC<AIErrorModalProps> = ({
  error,
  onDismiss,
  onRetry,
  onUseManual,
  isPremium = false,
  mode = 'budget',
}) => {
  if (!error) return null;

  return (
    <IonModal
      isOpen={!!error}
      onDidDismiss={onDismiss}
      style={{
        '--height': '75%',
      }}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>{error.title || 'Processing Error'}</IonTitle>
          <IonButtons slot="end">
            <IonButton
              onClick={onDismiss}
              style={{
                minWidth: '100px',
                paddingLeft: '20px',
                paddingRight: '20px',
              }}
            >
              Close
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        <div style={{ textAlign: 'center', padding: '2rem 1rem' }}>
          {/* Error Icon */}
          <IonIcon
            icon={warningOutline}
            style={{
              fontSize: '4rem',
              color: 'var(--ion-color-warning)',
              marginBottom: '1rem',
            }}
          />

          {/* Error Message */}
          <h3
            style={{ marginBottom: '1rem', color: 'var(--ion-text-color)' }}
          >
            {error.title}
          </h3>

          <IonText color="medium">
            <p style={{ marginBottom: '2rem', lineHeight: '1.6' }}>
              {error.message}
            </p>
          </IonText>

          {/* Suggestions Card */}
          {error.isRetryable && (
            <IonCard style={{ marginBottom: '2rem' }}>
              <IonCardHeader>
                <IonCardTitle style={{ fontSize: '1.1rem' }}>
                  <IonIcon
                    icon={informationCircle}
                    style={{ marginRight: '0.5rem', verticalAlign: 'middle' }}
                  />
                  Suggestions
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <IonList>
                  <IonItem lines="none">
                    <IonIcon
                      icon={checkmarkCircle}
                      slot="start"
                      color="success"
                    />
                    <IonLabel className="ion-text-wrap">
                      <p>
                        Ensure your CSV file contains transaction dates and
                        amounts
                      </p>
                    </IonLabel>
                  </IonItem>
                  <IonItem lines="none">
                    <IonIcon
                      icon={checkmarkCircle}
                      slot="start"
                      color="success"
                    />
                    <IonLabel className="ion-text-wrap">
                      <p>
                        Try uploading {mode === 'planner' ? 'the last month' : '2-3 months'} of data for best results
                      </p>
                    </IonLabel>
                  </IonItem>
                  <IonItem lines="none">
                    <IonIcon
                      icon={checkmarkCircle}
                      slot="start"
                      color="success"
                    />
                    <IonLabel className="ion-text-wrap">
                      <p>
                        Remove any header rows that aren't part of the data
                      </p>
                    </IonLabel>
                  </IonItem>
                  {isPremium && (
                    <IonItem lines="none">
                      <IonIcon
                        icon={checkmarkCircle}
                        slot="start"
                        color="success"
                      />
                      <IonLabel className="ion-text-wrap">
                        <p>
                          If the issue persists, try the "Easier - Your Own
                          AI" option
                        </p>
                      </IonLabel>
                    </IonItem>
                  )}
                </IonList>
              </IonCardContent>
            </IonCard>
          )}

          {/* Action Buttons */}
          <div
            style={{
              display: 'flex',
              gap: '1rem',
              justifyContent: 'center',
              flexWrap: 'wrap',
            }}
          >
            {error.isRetryable && (
              <IonButton onClick={onRetry} color="primary">
                <IonIcon icon={refreshCircleOutline} slot="start" />
                Try Again
              </IonButton>
            )}

            {!isPremium && error.isRetryable && onUseManual && (
              <IonButton fill="outline" onClick={onUseManual}>
                Use Manual Method
              </IonButton>
            )}
          </div>

          {/* Technical Details (collapsible) */}
          {error.originalError && (
            <details style={{ marginTop: '2rem', textAlign: 'left' }}>
              <summary
                style={{
                  cursor: 'pointer',
                  color: 'var(--ion-color-medium)',
                  fontSize: '0.9rem',
                  padding: '0.5rem',
                }}
              >
                Technical Details
              </summary>
              <div
                style={{
                  padding: '1rem',
                  backgroundColor: 'var(--ion-color-light)',
                  borderRadius: '8px',
                  marginTop: '0.5rem',
                }}
              >
                <code
                  style={{ fontSize: '0.85rem', wordBreak: 'break-word' }}
                >
                  {error.originalError}
                </code>
              </div>
            </details>
          )}
        </div>
      </IonContent>
    </IonModal>
  );
};