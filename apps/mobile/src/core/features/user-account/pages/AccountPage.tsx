import React from 'react';
import {
  IonContent,
  IonPage,
  IonButton,
  IonToast,
  IonText,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { SubscriptionManagement } from '@/core/features/subscription/components/SubscriptionManagement';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import DeleteAccountConfirmDialog from '@/core/features/user-account/components/DeleteAccountConfirmDialog';
import './AccountPage.scss';
import LegalText from '@/core/components/LegalText';

export const AccountPage: React.FC = () => {
  const { user } = useAuth();
  const [showDeleteConfirm, setShowDeleteConfirm] = React.useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [errorToastMessage, setErrorToastMessage] = React.useState(
    'Failed to delete account. Please try again or contact support.',
  );
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [soleOwnedBudgetNames, setSoleOwnedBudgetNames] = React.useState<
    string[] | null
  >(null);

  const userRepository = React.useMemo(() => new ApiUserRepository(), []);

  const handleDeleteAccount = () => {
    setShowDeleteConfirm(true);
    // Best-effort: name the budgets the dialog warns will be deleted
    // (D-019). Until the list arrives, and if the request fails, the dialog
    // shows its generic bullet; the confirmation is never blocked on this.
    setSoleOwnedBudgetNames(null);
    userRepository
      .getSoleOwnedBudgets()
      .then((budgets) => setSoleOwnedBudgetNames(budgets.map((b) => b.name)))
      .catch(() => setSoleOwnedBudgetNames(null));
  };

  const confirmDeleteAccount = async () => {
    try {
      setIsDeleting(true);
      // Keep modal open during delete - it will show a spinner via isLoading prop

      if (!user) {
        throw new Error('No user logged in');
      }

      // Use backend API to delete user and all related data
      await userRepository.hardDelete();

      // Close confirm dialog and show success dialog only after delete succeeds
      setShowDeleteConfirm(false);
      setShowSuccessDialog(true);

      // Automatically logout after 5 seconds and redirect to eb.app
      setTimeout(async () => {
        try {
          await AuthService.logout();
          window.location.href = 'https://eb.app';
        } catch (error) {
          console.error('Logout failed:', error);
          window.location.href = 'https://eb.app';
        }
      }, 5000);
    } catch (error) {
      const code = (error as { code?: string } | undefined)?.code;
      setErrorToastMessage(
        code === 'PADDLE_CANCEL_FAILED'
          ? 'We could not cancel your subscription. Try again in a few minutes, or contact support.'
          : code === 'PLAID_DISCONNECT_FAILED'
            ? 'We could not disconnect your bank connections. Try again in a few minutes, or contact support.'
            : 'Failed to delete account. Please try again or contact support.',
      );
      setShowErrorToast(true);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <IonPage>
      <AppHeader featureName="Billing" />
      <IonContent>
        <div className="account-page">
          <SubscriptionManagement />

          <div className="delete-account-section">
            <LegalText>
              <IonButton
                expand="block"
                fill="clear"
                color="danger"
                onClick={handleDeleteAccount}
                disabled={isDeleting}
              >
                <Icon
                  icon="Trash"
                  slot="start"
                  color="var(--ion-color-danger)"
                />
                {isDeleting ? 'Deleting Account...' : 'Delete Account'}
              </IonButton>
            </LegalText>
          </div>
        </div>
      </IonContent>

      {/* Delete Account Confirmation Dialog */}
      <DeleteAccountConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={confirmDeleteAccount}
        isDeleting={isDeleting}
        soleOwnedBudgetNames={soleOwnedBudgetNames}
      />

      {/* Success Dialog */}
      <StandardModalLayout
        isOpen={showSuccessDialog}
        onClose={() => {
          setShowSuccessDialog(false);
          window.location.href = 'https://eb.app';
        }}
        title="Account Deleted Successfully"
        hideSave
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                Your account and all associated data will be permanently deleted
                within 72 hours. If you had an active Premium subscription, it
                has been cancelled.
              </p>
              <p>You will be redirected in 5 seconds.</p>
            </IonText>
          </div>
        </IonContent>
      </StandardModalLayout>

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message={errorToastMessage}
        duration={5000}
        color="danger"
        position="top"
      />
    </IonPage>
  );
};

export default AccountPage;
