import React from 'react';
import { IonModal, IonContent, IonIcon } from '@ionic/react';
import { Bot } from 'lucide-react';
import { sparklesOutline, checkmarkCircle, ellipse } from 'ionicons/icons';

export type LoadingStage = 'analyzing' | 'creating' | 'finalizing';

interface AILoadingModalProps {
  isOpen: boolean;
  isProcessingAI: boolean;
  loadingStage: LoadingStage;
  loadingMessage: string;
  mode?: 'budget' | 'planner';
}

export const AILoadingModal: React.FC<AILoadingModalProps> = ({
  isOpen,
  isProcessingAI,
  loadingStage,
  loadingMessage,
  mode = 'budget',
}) => {
  return (
    <IonModal isOpen={isOpen} backdropDismiss={false} showBackdrop={true}>
      <IonContent className="ion-padding">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            height: '100%',
            textAlign: 'center',
            padding: '2rem',
          }}
        >
          {/* Animated Icon */}
          <div
            style={{
              position: 'relative',
              marginBottom: '2rem',
              animation: 'pulse 2s ease-in-out infinite',
            }}
          >
            <Bot
              size={80}
              style={{
                color: 'var(--ion-color-success)',
              }}
            />
            {/* Rotating circle animation */}
            <div
              style={{
                position: 'absolute',
                top: '-10px',
                left: '-10px',
                right: '-10px',
                bottom: '-10px',
                border: '3px solid var(--ion-color-success-tint)',
                borderRadius: '50%',
                borderTopColor: 'var(--ion-color-success)',
                animation: 'spin 1s linear infinite',
              }}
            />
          </div>

          {/* Main Loading Title */}
          <h2
            style={{ marginBottom: '0.5rem', color: 'var(--ion-text-color)' }}
          >
            {isProcessingAI
              ? 'AI Analysis in Progress'
              : 'Creating Your Budget'}
          </h2>

          {/* Dynamic Loading Message */}
          <p
            style={{
              fontSize: '1.1rem',
              color: 'var(--ion-color-medium)',
              marginBottom: '2rem',
              minHeight: '1.5rem',
            }}
          >
            {loadingMessage || 'Preparing your financial data...'}
          </p>

          {/* Progress Steps */}
          <div
            style={{
              width: '100%',
              maxWidth: '400px',
              marginBottom: '2rem',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '1rem',
                textAlign: 'left',
              }}
            >
              {/* Step 1 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  opacity:
                    isProcessingAI || loadingStage === 'analyzing' ? 1 : 0.5,
                }}
              >
                <IonIcon
                  icon={
                    isProcessingAI || loadingStage === 'analyzing'
                      ? sparklesOutline
                      : checkmarkCircle
                  }
                  style={{
                    fontSize: '1.5rem',
                    marginRight: '1rem',
                    color:
                      isProcessingAI || loadingStage === 'analyzing'
                        ? 'var(--ion-color-warning)'
                        : 'var(--ion-color-success)',
                  }}
                />
                <div>
                  <strong>Analyzing Transactions</strong>
                  <div
                    style={{
                      fontSize: '0.9rem',
                      color: 'var(--ion-color-medium)',
                    }}
                  >
                    {isProcessingAI
                      ? 'Processing with AI...'
                      : 'Identifying patterns and categories'}
                  </div>
                </div>
              </div>

              {/* Step 2 - Only show for budget mode */}
              {mode === 'budget' && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    opacity: loadingStage === 'creating' ? 1 : 0.5,
                  }}
                >
                  <IonIcon
                    icon={
                      loadingStage === 'creating'
                        ? sparklesOutline
                        : loadingStage === 'finalizing'
                          ? checkmarkCircle
                          : ellipse
                    }
                    style={{
                      fontSize: '1.5rem',
                      marginRight: '1rem',
                      color:
                        loadingStage === 'creating'
                          ? 'var(--ion-color-warning)'
                          : loadingStage === 'finalizing'
                            ? 'var(--ion-color-success)'
                            : 'var(--ion-color-medium)',
                    }}
                  />
                  <div>
                    <strong>Building Budget Structure</strong>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      Creating accounts and categories
                    </div>
                  </div>
                </div>
              )}

              {/* Step 3 - Only show for budget mode */}
              {mode === 'budget' && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    opacity: loadingStage === 'finalizing' ? 1 : 0.5,
                  }}
                >
                  <IonIcon
                    icon={
                      loadingStage === 'finalizing' ? sparklesOutline : ellipse
                    }
                    style={{
                      fontSize: '1.5rem',
                      marginRight: '1rem',
                      color:
                        loadingStage === 'finalizing'
                          ? 'var(--ion-color-warning)'
                          : 'var(--ion-color-medium)',
                    }}
                  />
                  <div>
                    <strong>Finalizing Setup</strong>
                    <div
                      style={{
                        fontSize: '0.9rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      Setting up items and schedules
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Processing note */}
          <p
            style={{
              fontSize: '0.85rem',
              color: 'var(--ion-color-medium)',
              marginTop: '1rem',
            }}
          >
            This usually takes 1-3 minutes
          </p>
        </div>

        {/* CSS for animations */}
        <style>{`
          @keyframes spin {
            to { transform: rotate(360deg); }
          }
          @keyframes pulse {
            0%, 100% { transform: scale(1); }
            50% { transform: scale(1.05); }
          }
        `}</style>
      </IonContent>
    </IonModal>
  );
};
