import React from 'react';
import { IonContent, IonPage, IonButton, IonToast, IonText } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { SubscriptionManagement } from '@/core/features/subscription/components/SubscriptionManagement';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import DeleteAccountConfirmDialog from '@/core/features/user-account/components/DeleteAccountConfirmDialog';
import './AccountPage.scss';

export const AccountPage: React.FC = () => {
  const { user } = useAuth();
  const [showDeleteConfirm, setShowDeleteConfirm] = React.useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const userRepository = React.useMemo(() => new ApiUserRepository(), []);

  const handleDeleteAccount = () => {
    setShowDeleteConfirm(true);
  };

  const confirmDeleteAccount = async () => {
    console.log('[Account Delete] confirmDeleteAccount called');
    try {
      setIsDeleting(true);
      // Keep modal open during delete - it will show a spinner via isLoading prop

      if (!user) {
        console.error('[Account Delete] No user logged in - aborting');
        throw new Error('No user logged in');
      }

      console.log('[Account Delete] Calling hardDelete...');
      // Use backend API to delete user and all related data
      await userRepository.hardDelete();
      console.log('[Account Delete] hardDelete completed successfully');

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
      console.error('[Account Delete] Failed:', error);
      setShowErrorToast(true);
    } finally {
      console.log('[Account Delete] Finally block - resetting isDeleting');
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
            <IonButton
              expand="block"
              fill="clear"
              color="danger"
              onClick={handleDeleteAccount}
              disabled={isDeleting}
            >
              <Icon icon="Trash" slot="start" color="var(--ion-color-danger)" />
              {isDeleting ? 'Deleting Account...' : 'Delete Account'}
            </IonButton>
          </div>
        </div>
      </IonContent>

      {/* Delete Account Confirmation Dialog */}
      <DeleteAccountConfirmDialog
        isOpen={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={confirmDeleteAccount}
        isDeleting={isDeleting}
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
                within 72 hours. Any active subscription will also be cancelled.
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
        message="Failed to delete account. Please try again or contact support."
        duration={5000}
        color="danger"
        position="top"
      />
    </IonPage>
  );
};

export default AccountPage;
