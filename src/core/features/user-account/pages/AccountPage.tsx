import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonToast,
} from '@ionic/react';
import { person, trash } from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { SubscriptionManagement } from '@/core/features/user-account/components/SubscriptionManagement/SubscriptionManagement';
import { FirestoreUserRepository } from '@/core/features/user-account/repositories/FirestoreUserRepository';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import { db } from '@/core/config/firebase-config';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { CustomDialog } from '@/core/components/CustomDialog';
import './AccountPage.scss';

export const AccountPage: React.FC = () => {
  const { user } = useAuth();
  const [showDeleteAlert, setShowDeleteAlert] = React.useState(false);
  const [showInitialConfirmAlert, setShowInitialConfirmAlert] =
    React.useState(false);
  const [showSuccessDialog, setShowSuccessDialog] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const userRepository = React.useMemo(
    () => new FirestoreUserRepository(db),
    [],
  );

  const handleDeleteAccount = async () => {
    // Show initial confirmation dialog explaining subscription requirements
    setShowInitialConfirmAlert(true);
  };

  const proceedWithDeletion = async () => {
    setShowInitialConfirmAlert(false);

    // Show final confirmation dialog for account deletion
    setShowDeleteAlert(true);
  };

  const confirmDeleteAccount = async () => {
    try {
      setIsDeleting(true);
      setShowDeleteAlert(false);

      // Set the Firebase user for the repository
      if (user) {
        await userRepository.setUser(user);

        // Perform soft delete by setting 'x' attribute to true
        await userRepository.softDelete();

        setShowSuccessDialog(true);

        // Automatically logout after 5 seconds and redirect to eb.app
        setTimeout(async () => {
          try {
            await AuthService.logout();
            // Redirect to https://eb.app after logout
            window.location.href = 'https://eb.app';
          } catch (error) {
            console.error('Logout failed:', error);
            // Still redirect even if logout fails
            window.location.href = 'https://eb.app';
          }
        }, 5000);
      }
    } catch (error) {
      console.error('Account deletion failed:', error);
      setShowErrorToast(true);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <div className="account-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={person} />
                  <span>Account Information</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Email</h3>
                    <p>{user?.email || 'Not available'}</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <SubscriptionManagement />

          <IonCard>
            <IonCardContent>
              <IonButton
                expand="block"
                fill="outline"
                color="danger"
                onClick={handleDeleteAccount}
                disabled={isDeleting}
              >
                <IonIcon icon={trash} slot="start" />
                {isDeleting ? 'Deleting Account...' : 'Delete Account'}
              </IonButton>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>

      {/* Initial confirmation dialog explaining subscription requirements */}
      <CustomDialog
        isOpen={showInitialConfirmAlert}
        onDidDismiss={() => setShowInitialConfirmAlert(false)}
        title="Delete Account"
        dialogType="warning"
        body={
          <div>
            <p>
              Before proceeding, please note that you are responsible for
              canceling any active subscriptions through your app store (Google
              Play or Apple App Store).
            </p>
          </div>
        }
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Continue',
            role: 'confirm',
            handler: proceedWithDeletion,
          },
        ]}
      />

      {/* Final account deletion confirmation dialog */}
      <CustomDialog
        isOpen={showDeleteAlert}
        onDidDismiss={() => setShowDeleteAlert(false)}
        title="Delete Account"
        dialogType="warning"
        body={
          <div>
            <p>Are you sure you want to delete your account?</p>
            <p>
              <strong>
                This action cannot be undone. All your data will be permanently
                deleted within 24 hours.
              </strong>
            </p>
          </div>
        }
        buttons={[
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'Delete Account',
            role: 'destructive',
            handler: confirmDeleteAccount,
          },
        ]}
      />

      {/* Success Dialog */}
      <CustomDialog
        isOpen={showSuccessDialog}
        onDidDismiss={() => setShowSuccessDialog(false)}
        title="Account Deletion Initiated"
        dialogType="info"
        body={
          <div>
            <p>
              Account deletion initiated. Please cancel any active subscriptions
              through your app store.
            </p>
            <p>
              <strong>You will be logged out in 5 seconds.</strong>
            </p>
          </div>
        }
        buttons={[
          {
            text: 'OK',
            role: 'cancel',
          },
        ]}
      />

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
