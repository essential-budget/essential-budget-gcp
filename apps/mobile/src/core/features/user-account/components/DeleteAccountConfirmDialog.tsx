import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface DeleteAccountConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isDeleting: boolean;
}

const DeleteAccountConfirmDialog: React.FC<DeleteAccountConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isDeleting,
}) => {
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Account"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>
                This action cannot be undone. All your data will be permanently
                deleted immediately.
              </strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Before proceeding, please note that you are responsible for
              canceling any active subscriptions through your app store (Google
              Play or Apple App Store).
            </p>
            <p>Are you sure you want to delete your account?</p>
          </IonText>

          {/* Delete button */}
          <div style={{ marginTop: '2rem', display: 'flex', justifyContent: 'center' }}>
            <IonButton
              className="responsive-button"
              color="danger"
              onClick={onConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting Account...' : 'Delete My Account'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default DeleteAccountConfirmDialog;
