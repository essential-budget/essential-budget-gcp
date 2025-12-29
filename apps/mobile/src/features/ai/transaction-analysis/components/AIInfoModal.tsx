import React from 'react';
import {
  IonContent,
  IonButton,
  IonText,
} from '@ionic/react';
import {
  informationCircleOutline,
  checkmarkCircleOutline,
  alertCircleOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';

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
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      canDismiss={false}
    >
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
          <Icon
            ionIcon={getIcon()}
            style={{
              fontSize: '4rem',
              color: getIconColor(),
              marginBottom: '1.5rem',
            }}
          />

          {/* Message */}
          <IonText>
            <p style={{
              marginBottom: '1rem',
              color: 'var(--ion-text-color)',
              fontWeight: 400,
              fontSize: '0.95rem',
              lineHeight: 1.6,
              whiteSpace: 'pre-line',
              textAlign: 'left',
            }}>
              {message}
            </p>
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

        {/* Close button */}
        <div className="modal-action-buttons">
          <IonButton
            expand="block"
            className="responsive-button"
            onClick={onClose}
            color={type === 'success' ? 'success' : 'primary'}
          >
            Close
          </IonButton>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};