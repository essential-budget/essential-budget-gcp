import React from 'react';
import { IonModal, IonContent, IonIcon } from '@ionic/react';
import { useTheme } from '@/core/contexts/ThemeContext';
import './AILoadingModal.scss';

export type LoadingStage = 'analyzing' | 'creating' | 'finalizing';

interface AILoadingModalProps {
  isOpen: boolean;
  isProcessingAI: boolean;
  loadingStage: LoadingStage;
  loadingMessage: string;
}

export const AILoadingModal: React.FC<AILoadingModalProps> = ({
  isOpen,
  isProcessingAI,
  loadingStage,
  loadingMessage,
}) => {
  const { palette } = useTheme();
  const primaryColor = palette.pal[0];

  return (
    <IonModal
      isOpen={isOpen}
      backdropDismiss={false}
      showBackdrop={true}
      style={{ '--backdrop-opacity': '0.7' } as React.CSSProperties}
    >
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
            className="ai-loading-icon-container"
            style={{
              position: 'relative',
              marginBottom: '2rem',
              overflow: 'visible',
            }}
          >
            <IonIcon
              src="/eb-pig-animated.svg?v=1"
              style={{
                width: '160px',
                height: '140px',
                margin: '30px',
                color: primaryColor,
              }}
            />
            {/* Rotating circle animation */}
            <div
              className="ai-loading-spinner"
              style={{
                position: 'absolute',
                top: '-14px',
                left: '-14px',
                right: '-14px',
                bottom: '-14px',
                border: `6px solid ${primaryColor}30`,
                borderRadius: '50%',
                borderTopColor: primaryColor,
              }}
            />
          </div>

          {/* Main Loading Title */}
          <h2
            style={{ marginBottom: '0.5rem', color: 'var(--ion-text-color)' }}
          >
            {/* EB is Hard at Work...
            Building a personalized budget based on your spending
            Usually done in under 2 minutes */}
            {/* EB is Hard at Work...
            Reconciling your recent transactions with your budget
             */}
            EB is hard at work!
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
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  opacity:
                    isProcessingAI || loadingStage === 'analyzing' ? 1 : 0.5,
                }}
              ></div>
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
            Usually done in under 2 minutes
          </p>
        </div>

      </IonContent>
    </IonModal>
  );
};
