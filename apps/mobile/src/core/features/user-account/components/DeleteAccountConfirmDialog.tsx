import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface DeleteAccountConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isDeleting: boolean;
  /**
   * Names of the budgets that will be deleted with the account (the user is
   * their only owner), fetched best-effort when the dialog opens. `null`
   * while loading or when the request failed; the generic bullet then
   * stands alone (D-019).
   */
  soleOwnedBudgetNames?: string[] | null;
}

const DeleteAccountConfirmDialog: React.FC<DeleteAccountConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  isDeleting,
  soleOwnedBudgetNames = null,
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
                categories, flows, history, and scanned receipts)
                {soleOwnedBudgetNames && soleOwnedBudgetNames.length > 0 && (
                  <ul style={{ marginTop: '0.25rem', paddingLeft: '1.25rem' }}>
                    {soleOwnedBudgetNames.map((name, index) => (
                      <li key={`${name}-${index}`}>{name}</li>
                    ))}
                  </ul>
                )}
              </li>
              <li>Private themes and icon sets</li>
              <li>
                Your bank connections (access is also removed on the bank's
                side)
              </li>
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
                Anonymized Community Prices statistics already published (they
                cannot be tied back to you)
              </li>
              <li>Audit logs (for legal compliance)</li>
              <li>
                The record that you accepted the Community Content notice (kept
                with its date and your email address for legal compliance)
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
