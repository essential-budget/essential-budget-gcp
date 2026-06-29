import React from 'react';
import {
  IonContent,
  IonPage,
  IonList,
  IonItem,
  IonLabel,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonText,
} from '@ionic/react';
import { Browser } from '@capacitor/browser';
import { Icon } from '@/core/components/Icon';
import {
  businessOutline,
  shieldOutline,
  documentOutline,
  mailOutline,
  callOutline,
  locationOutline,
  cardOutline,
  globeOutline,
} from 'ionicons/icons';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import './AboutPage.scss';

export const AboutPage: React.FC = () => {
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

  const handleBillingPolicy = async () => {
    try {
      await Browser.open({ url: 'https://eb.app/billing-policy.html' });
    } catch (error) {
      console.error('Failed to open billing policy:', error);
    }
  };

  const handleGeonames = async () => {
    try {
      await Browser.open({ url: 'https://www.geonames.org' });
    } catch (error) {
      console.error('Failed to open GeoNames:', error);
    }
  };

  const handleGeonamesLicense = async () => {
    try {
      await Browser.open({
        url: 'https://creativecommons.org/licenses/by/4.0/',
      });
    } catch (error) {
      console.error('Failed to open data license:', error);
    }
  };

  return (
    <IonPage>
      <AppHeader featureName="About" />
      <IonContent>
        <div className="about-page">
          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <span>Essential Budget&apos;s Mission</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent className="mission-statement">
              <IonText>
                Make powerful budgeting tools freely available to everyday
                people living paycheck to paycheck - helping them easily
                organize and improve their financial lives.
              </IonText>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <span>Company Information</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonList>
                <IonItem lines="none">
                  <Icon ionIcon={businessOutline} slot="start" />
                  <IonLabel>
                    <h3>Company Name</h3>
                    <p>EB App LLC</p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <Icon ionIcon={locationOutline} slot="start" />
                  <IonLabel>
                    <h3>Mailing Address</h3>
                    <p>
                      30 N Gould St #52260
                      <br />
                      Sheridan, WY 82801
                    </p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <Icon ionIcon={callOutline} slot="start" />
                  <IonLabel>
                    <h3>Phone</h3>
                    <p>(555) 555-0100</p>
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <Icon ionIcon={mailOutline} slot="start" />
                  <IonLabel>
                    <h3>Email</h3>
                    <p>team@eb.app</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <span>Legal</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent className="policies-section">
              <IonList>
                <IonItem button lines="none" onClick={handlePrivacyPolicy}>
                  <Icon ionIcon={shieldOutline} slot="start" />
                  <IonLabel>
                    <h3>Privacy Policy</h3>
                    <p>View our privacy policy</p>
                  </IonLabel>
                </IonItem>
                <IonItem button lines="none" onClick={handleTermsOfService}>
                  <Icon ionIcon={documentOutline} slot="start" />
                  <IonLabel>
                    <h3>Terms of Service</h3>
                    <p>View our terms of service</p>
                  </IonLabel>
                </IonItem>
                <IonItem button lines="none" onClick={handleBillingPolicy}>
                  <Icon ionIcon={cardOutline} slot="start" />
                  <IonLabel>
                    <h3>Billing Policy</h3>
                    <p>View our billing policy</p>
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          <IonCard>
            <IonCardHeader>
              <IonCardTitle>
                <div className="section-header">
                  <span>Acknowledgements</span>
                </div>
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <IonText>
                Community Prices uses United States postal code data from
                GeoNames, licensed under Creative Commons Attribution 4.0 (CC BY
                4.0).
              </IonText>
              <IonList>
                <IonItem button lines="none" onClick={handleGeonames}>
                  <Icon ionIcon={globeOutline} slot="start" />
                  <IonLabel>
                    <h3>GeoNames</h3>
                    <p>geonames.org</p>
                  </IonLabel>
                </IonItem>
                <IonItem button lines="none" onClick={handleGeonamesLicense}>
                  <Icon ionIcon={documentOutline} slot="start" />
                  <IonLabel>
                    <h3>License</h3>
                    <p>CC BY 4.0</p>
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
