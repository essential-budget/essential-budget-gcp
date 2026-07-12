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
      isLoading={isDeleting}
      canDismiss={!isDeleting}
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>This action cannot be undone.</strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Your account and all associated data will be permanently deleted
              within 72 hours. If you have an active Premium subscription, it
              will be cancelled immediately so you are not billed again.
            </p>
            <p style={{ marginBottom: '1rem' }}>
              <strong>The following WILL be deleted:</strong>
            </p>
            <ul style={{ marginBottom: '1rem', paddingLeft: '1.5rem' }}>
              <li>
                Budgets where you are the only owner (including all accounts,
                categories, flows, and history)
              </li>
              <li>Private themes and icon sets</li>
            </ul>
            <p style={{ marginBottom: '1rem' }}>
              <strong>The following will NOT be deleted:</strong>
            </p>
            <ul style={{ marginBottom: '1rem', paddingLeft: '1.5rem' }}>
              <li>
                Shared budgets that have other owners (your access will be
                removed)
              </li>
              <li>
                Published themes and icon sets (will remain in the community as
                &quot;Unknown User&quot;)
              </li>
              <li>
                Audit logs (e.g., UGC consent records for legal compliance)
              </li>
            </ul>
            <p>Are you sure you want to delete your account?</p>
          </IonText>

          {/* Delete button */}
          <div
            style={{
              marginTop: '2rem',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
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
