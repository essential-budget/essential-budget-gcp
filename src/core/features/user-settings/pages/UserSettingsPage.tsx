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
} from '@ionic/react';
import { settings } from 'ionicons/icons';
import { useTheme } from '@/core/features/app/App';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import CheckboxSelector from '@/core/components/CheckboxSelector';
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
                <CheckboxSelector
                  label="Dark Mode"
                  checked={isDark}
                  onToggle={() => {
                    toggleTheme();
                  }}
                />
              </IonList>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default UserSettingsPage;
