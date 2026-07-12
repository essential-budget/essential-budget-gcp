import React from 'react';
import { IonContent, IonButton, IonText } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface AIInfoModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  type?: 'info' | 'success' | 'warning';
  onClose: () => void;
  /** Optional action button (e.g. "Continue Anyway") */
  actionLabel?: string;
  onAction?: () => void;
}

export const AIInfoModal: React.FC<AIInfoModalProps> = ({
  isOpen,
  title,
  message,
  type = 'info',
  onClose,
  actionLabel,
  onAction,
}) => {
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      canDismiss
      useReadableFonts
    >
      <IonContent className="ion-padding">
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            padding: '1rem',
          }}
        >
          {/* Message */}
          <IonText>
            <p
              style={{
                marginBottom: '1rem',
                color: 'var(--ion-text-color)',
                fontWeight: 400,
                fontSize: '0.95rem',
                lineHeight: 1.6,
                whiteSpace: 'pre-line',
                textAlign: 'left',
              }}
            >
              {message}
            </p>
          </IonText>

          {/* Additional info for no matches */}
          {type === 'info' && message.includes('no new matches') && (
            <IonText color="medium">
              <p style={{ fontSize: '0.9rem', lineHeight: 1.6 }}>
                This means these transactions have already been processed and
                added to your budget flows. There's nothing more to do!
              </p>
            </IonText>
          )}
        </div>

        {/* Action buttons */}
        <div className="modal-action-buttons">
          {actionLabel && onAction && (
            <IonButton
              expand="block"
              className="responsive-button"
              onClick={onAction}
            >
              {actionLabel}
            </IonButton>
          )}
          <IonButton
            expand="block"
            className="responsive-button"
            onClick={onClose}
            fill={actionLabel ? 'outline' : 'solid'}
            color={type === 'success' ? 'success' : 'primary'}
          >
            Close
          </IonButton>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};
