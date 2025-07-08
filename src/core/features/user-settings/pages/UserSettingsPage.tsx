import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonToggle,
} from '@ionic/react';
import { settings } from 'ionicons/icons';
import { useTheme } from '@/core/features/app/App';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './UserSettingsPage.scss';

export const UserSettingsPage: React.FC = () => {
  const { isDark, toggleTheme } = useTheme();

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
                  <span>Settings</span>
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
        </div>
      </IonContent>
    </IonPage>
  );
};

export default UserSettingsPage;
