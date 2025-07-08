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
} from '@ionic/react';
import { Browser } from '@capacitor/browser';
import {
  business,
  shield,
  document,
  mail,
  call,
  location,
  library,
  globe,
} from 'ionicons/icons';
import { AuthService } from '@/core/features/user-account/services/AuthService';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './AboutPage.scss';

export const AboutPage: React.FC = () => {
  const handleSignOut = async () => {
    try {
      await AuthService.logout();
    } catch (error) {
      console.error('Sign out error:', error);
    }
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

  const handleVisitWebsite = async () => {
    try {
      await Browser.open({ url: 'https://eb.app' });
    } catch (error) {
      console.error('Failed to open website:', error);
    }
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <div className="about-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={globe} />
                  <span>Easiest Budget</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonText>
                <p style={{ marginBottom: '24px' }}>
                  Take control of your finances with the easiest budgeting app
                  designed for real life. Schedule one-time or recurring items
                  (income or expense), then see your projected, running bank
                  balances for the next two years. Stay on track by resolving
                  items in the planner, and keep them in searchable history.
                </p>
              </IonText>
              <IonButton
                expand="block"
                fill="outline"
                onClick={handleVisitWebsite}
              >
                <IonIcon icon={globe} slot="start" />
                Visit eb.app
              </IonButton>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={business} />
                  <span>Company Information</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem lines="none">
                  <IonIcon icon={business} slot="start" />
                  <IonLabel>
                    <h3>Company Name</h3>
                    <p>EB App LLC</p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={location} slot="start" />
                  <IonLabel>
                    <h3>Address</h3>
                    <p>
                      30 N Gould St #52260
                      <br />
                      Sheridan, WY 82801
                    </p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={call} slot="start" />
                  <IonLabel>
                    <h3>Phone</h3>
                    <p>(555) 555-0100</p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={mail} slot="start" />
                  <IonLabel>
                    <h3>Email</h3>
                    <p>support@eb.app</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <IonIcon icon={library} />
                  <span>Legal</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent className="policies-section">
              <IonList>
                <IonItem button lines="none" onClick={handlePrivacyPolicy}>
                  <IonIcon icon={shield} slot="start" />
                  <IonLabel>
                    <h3>Privacy Policy</h3>
                    <p>View our privacy policy</p>
                  </IonLabel>
                </IonItem>
                <IonItem button lines="none" onClick={handleTermsOfService}>
                  <IonIcon icon={document} slot="start" />
                  <IonLabel>
                    <h3>Terms of Service</h3>
                    <p>View our terms of service</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>
        </div>
      </IonContent>
    </IonPage>
  );
};

export default AboutPage;
