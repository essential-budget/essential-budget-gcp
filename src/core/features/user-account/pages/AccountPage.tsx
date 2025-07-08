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
  IonAlert,
} from '@ionic/react';
import { person, trash } from 'ionicons/icons';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { SubscriptionManagement } from '@/core/features/user-account/components/SubscriptionManagement/SubscriptionManagement';
import { useSubscription } from '@/core/features/user-account/hooks/useSubscription';
import { SubscriptionStatus } from '@/core/features/user-account/services/SubscriptionService/types';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './AccountPage.scss';

export const AccountPage: React.FC = () => {
  const { user } = useAuth();
  const {
    subscriptionInfo,
    hasActiveSubscription,
    openSubscriptionManagement,
  } = useSubscription();
  const [showDeleteAlert, setShowDeleteAlert] = React.useState(false);
  const [showSubscriptionBlockAlert, setShowSubscriptionBlockAlert] =
    React.useState(false);

  const handleDeleteAccount = async () => {
    // Check if user has an active subscription (including cancelled but not expired)
    const isSubscriptionActive =
      hasActiveSubscription ||
      (subscriptionInfo?.status === SubscriptionStatus.Cancelled &&
        subscriptionInfo?.expiryDate &&
        subscriptionInfo.expiryDate.toDate() > new Date());

    if (isSubscriptionActive) {
      // Block deletion if subscription is still active
      setShowSubscriptionBlockAlert(true);
      return;
    }

    // Show confirmation dialog for account deletion
    setShowDeleteAlert(true);
  };

  const confirmDeleteAccount = async () => {
    // TODO: Implement actual account deletion
    // 1. Send deletion request to backend
    // 2. Mark all user data for deletion
    // 3. Send confirmation email
    // 4. Log user out
    // 5. Redirect to login page
    console.log('Account deletion confirmed - implement backend call');

    // For now, just close the dialog
    setShowDeleteAlert(false);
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
              >
                <IonIcon icon={trash} slot="start" />
                Delete Account
              </IonButton>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>

      {/* Alert for active subscription blocking deletion */}
      <IonAlert
        isOpen={showSubscriptionBlockAlert}
        onDidDismiss={() => setShowSubscriptionBlockAlert(false)}
        header="Cannot Delete Account"
        message="You cannot delete your account while you have an active subscription. Please cancel your subscription and wait for it to expire before deleting your account."
        buttons={[
          {
            text: 'OK',
            role: 'cancel',
          },
          {
            text: 'Manage Subscription',
            handler: () => {
              openSubscriptionManagement();
            },
          },
        ]}
      />

      {/* Alert for account deletion confirmation */}
      <IonAlert
        isOpen={showDeleteAlert}
        onDidDismiss={() => setShowDeleteAlert(false)}
        header="Delete Account"
        message="Are you sure you want to delete your account? This action cannot be undone. All your data will be permanently deleted and you will receive an email confirmation when the deletion is complete."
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
    </IonPage>
  );
};

export default AccountPage;
