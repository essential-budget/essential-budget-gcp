import React from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonIcon,
  IonText,
} from '@ionic/react';
import {
  informationCircleOutline,
  checkmarkCircleOutline,
  alertCircleOutline,
} from 'ionicons/icons';

interface AIInfoModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning';
  onClose: () => void;
}

export const AIInfoModal: React.FC<AIInfoModalProps> = ({
  isOpen,
  title,
  message,
  type = 'info',
  onClose,
}) => {
  const getIcon = () => {
    switch (type) {
      case 'success':
        return checkmarkCircleOutline;
      case 'warning':
        return alertCircleOutline;
      default:
        return informationCircleOutline;
    }
  };

  const getIconColor = () => {
    switch (type) {
      case 'success':
        return 'var(--ion-color-success)';
      case 'warning':
        return 'var(--ion-color-warning)';
      default:
        return 'var(--ion-color-primary)';
    }
  };

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onClose}
      backdropDismiss={false}
      showBackdrop={true}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>{title}</IonTitle>
        </IonToolbar>
      </IonHeader>

      <IonContent className="ion-padding">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '300px',
            textAlign: 'center',
            padding: '2rem',
          }}
        >
          {/* Icon */}
          <IonIcon
            icon={getIcon()}
            style={{
              fontSize: '4rem',
              color: getIconColor(),
              marginBottom: '1.5rem',
            }}
          />

          {/* Message */}
          <IonText>
            <h3 style={{
              marginBottom: '1rem',
              color: 'var(--ion-text-color)',
              fontWeight: 500
            }}>
              {message}
            </h3>
          </IonText>

          {/* Additional info for no matches */}
          {type === 'info' && message.includes('no new matches') && (
            <IonText color="medium">
              <p style={{ fontSize: '0.9rem', lineHeight: 1.6 }}>
                This means these transactions have already been processed and added to your budget items.
                There's nothing more to do!
              </p>
            </IonText>
          )}
        </div>
      </IonContent>

      {/* Footer with Close button */}
      <div style={{
        padding: '16px',
        borderTop: '1px solid var(--ion-color-light-shade)',
        background: 'var(--ion-background-color)'
      }}>
        <IonButton
          expand="block"
          onClick={onClose}
          color={type === 'success' ? 'success' : 'primary'}
        >
          Close
        </IonButton>
      </div>
    </IonModal>
  );
};