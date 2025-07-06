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
  IonText,
  IonToggle,
  IonAlert,
} from '@ionic/react';
import { Browser } from '@capacitor/browser';
import {
  person,
  moon,
  logOut,
  shield,
  document,
  mail,
  informationCircle,
  trash,
} from 'ionicons/icons';
import { useAuth } from '../contexts/AuthContext';
import { useApp } from '../contexts/AppContext';
import { useTheme } from '../App';
import { AuthService } from '../services/AuthService';
import { SubscriptionManagement } from '../components/SubscriptionManagement';
import { useSubscription } from '../hooks/useSubscription';
import { SubscriptionStatus } from '../types/SubscriptionTypes';
import AppHeader from '../components/AppHeader';
import './SettingsPage.scss';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const { preferences, preferencesActions } = useApp();
  const { isDark, toggleTheme } = useTheme();
  const {
    subscriptionInfo,
    hasActiveSubscription,
    openSubscriptionManagement,
  } = useSubscription();
  const [showDeleteAlert, setShowDeleteAlert] = React.useState(false);
  const [showSubscriptionBlockAlert, setShowSubscriptionBlockAlert] =
    React.useState(false);

  const handleSignOut = async () => {
    try {
      await AuthService.logout();
    } catch (error) {
      console.error('Sign out error:', error);
    }
  };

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

  const handlePrivacyPolicy = async () => {
    try {
      await Browser.open({ url: 'https://eb.app/privacy-policy.html' });
    } catch (error) {
      console.error('Failed to open privacy policy:', error);
    }
  };

  const handleTermsOfService = async () => {
    try {
      await Browser.open({ url: 'https://eb.app/terms-of-service.html' });
    } catch (error) {
      console.error('Failed to open terms of service:', error);
    }
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <div className="settings-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={person} />
                  <span>Account</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem>
                  <IonLabel>
                    <h3>Email</h3>
                    <p>{user?.email || 'Not available'}</p>
                  </IonLabel>
                </IonItem>
              </IonList>

              <IonButton
                expand="block"
                fill="outline"
                color="danger"
                onClick={handleDeleteAccount}
                style={{ marginTop: '16px' }}
              >
                <IonIcon icon={trash} slot="start" />
                Delete Account
              </IonButton>
            </IonCardContent>
          </IonCard>

          <SubscriptionManagement />

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={moon} />
                  <span>Appearance</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList lines="none">
                <IonItem>
                  <IonLabel>
                    <h3>Dark Mode</h3>
                    <p>Toggle between light and dark themes</p>
                  </IonLabel>
                  <IonToggle
                    checked={isDark}
                    onIonChange={() => {
                      toggleTheme();
                    }}
                    slot="end"
                  />
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={informationCircle} />
                  <span>About</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem button onClick={handlePrivacyPolicy}>
                  <IonIcon icon={shield} slot="start" />
                  <IonLabel>
                    <h3>Privacy Policy</h3>
                    <p>View our privacy policy</p>
                  </IonLabel>
                </IonItem>
                <IonItem button onClick={handleTermsOfService}>
                  <IonIcon icon={document} slot="start" />
                  <IonLabel>
                    <h3>Terms of Service</h3>
                    <p>View our terms of service</p>
                  </IonLabel>
                </IonItem>
                <IonItem>
                  <IonIcon icon={mail} slot="start" />
                  <IonLabel>
                    <h3>Contact Support</h3>
                    <p>support@eb.app</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardContent>
              <IonButton
                expand="block"
                fill="outline"
                color="danger"
                onClick={handleSignOut}
              >
                <IonIcon icon={logOut} slot="start" />
                Sign Out
              </IonButton>
            </IonCardContent>
          </IonCard>

          <div className="app-info">
            <IonText color="medium">
              <p>Easiest Budget v0.0.1</p>
              <p>© 2024 Easiest Budget. All rights reserved.</p>
            </IonText>
          </div>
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
