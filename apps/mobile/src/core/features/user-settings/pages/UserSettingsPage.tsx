import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonToast,
} from '@ionic/react';
import { settings, mail } from 'ionicons/icons';
import { useTheme } from '@/core/features/app/App';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { FirestoreUserRepository } from '@/core/features/user-account/repositories/FirestoreUserRepository';
import { db } from '@/core/config/firebase-config';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import CheckboxSelector from '@/core/components/CheckboxSelector';
import CheckboxSelectorWithDescription from '@/core/components/CheckboxSelector/CheckboxSelectorWithDescription';
import './UserSettingsPage.scss';

export const UserSettingsPage: React.FC = () => {
  const { isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const { preferences, preferencesActions } = useApp();
  const [emailPreferences, setEmailPreferences] = React.useState({
    optOut: false,
    svcUpdates: false,
    features: false,
  });
  const [savingPreferences, setSavingPreferences] = React.useState(false);
  const [showErrorToast, setShowErrorToast] = React.useState(false);

  const userRepository = React.useMemo(
    () => new FirestoreUserRepository(db),
    [],
  );

  // Load email preferences on mount
  React.useEffect(() => {
    const loadEmailPreferences = async () => {
      if (user) {
        try {
          await userRepository.setUser(user);
          const userData = await userRepository.getById(user.uid);
          if (userData?.emlPref) {
            setEmailPreferences({
              optOut: userData.emlPref.optOut || false,
              svcUpdates: userData.emlPref.svcUpdates || false,
              features: userData.emlPref.features || false,
            });
          }
        } catch (error) {
          console.error('Failed to load email preferences:', error);
        }
      }
    };
    loadEmailPreferences();
  }, [user, userRepository]);

  const handleEmailPreferenceChange = async (
    preference: 'optOut' | 'svcUpdates' | 'features',
    value: boolean,
  ) => {
    try {
      setSavingPreferences(true);
      
      const newPreferences = {
        ...emailPreferences,
        [preference]: value,
      };

      // If opting out of all, also opt out of individual categories
      if (preference === 'optOut' && value === true) {
        newPreferences.svcUpdates = true;
        newPreferences.features = true;
      }

      setEmailPreferences(newPreferences);

      if (user) {
        await userRepository.setUser(user);
        await userRepository.updateProfile({
          emlPref: newPreferences,
        });
      }
    } catch (error) {
      console.error('Failed to save email preferences:', error);
      setShowErrorToast(true);
    } finally {
      setSavingPreferences(false);
    }
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <div className="app-settings-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={settings} />
                  <span>App Settings</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList lines="none">
                <CheckboxSelector
                  label="Dark Mode"
                  checked={isDark}
                  onToggle={() => {
                    toggleTheme();
                  }}
                />
                <CheckboxSelectorWithDescription
                  label="Single Tap to Edit"
                  description="Open edit dialogs with a single tap on grid items"
                  checked={preferences.singleTapEdit}
                  onToggle={(checked) => {
                    preferencesActions.setSingleTapEdit(checked);
                  }}
                />
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={mail} />
                  <span>Email Opt-Out Preferences</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p style={{ fontSize: '14px', color: 'var(--ion-color-medium)', marginBottom: '16px' }}>
                Check the boxes below to stop receiving emails
              </p>
              <IonList lines="none">
                <CheckboxSelectorWithDescription
                  label="Stop all emails"
                  description="Opt out of all email communications"
                  checked={emailPreferences.optOut}
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('optOut', checked)
                  }
                  disabled={savingPreferences}
                />
                <CheckboxSelectorWithDescription
                  label="Stop service updates"
                  description="No emails about service changes or issues"
                  checked={emailPreferences.svcUpdates || emailPreferences.optOut}
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('svcUpdates', checked)
                  }
                  disabled={savingPreferences || emailPreferences.optOut}
                />
                <CheckboxSelectorWithDescription
                  label="Stop feature announcements"
                  description="No emails about new features and improvements"
                  checked={emailPreferences.features || emailPreferences.optOut}
                  onToggle={(checked) =>
                    handleEmailPreferenceChange('features', checked)
                  }
                  disabled={savingPreferences || emailPreferences.optOut}
                />
              </IonList>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message="Failed to save preferences. Please try again."
        duration={3000}
        color="danger"
        position="top"
      />
    </IonPage>
  );
};

export default UserSettingsPage;
