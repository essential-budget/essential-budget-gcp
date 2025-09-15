/**
 * PriceInsightsPage
 * Main page for price intelligence and grocery optimization
 */

import React, { useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButtons,
  IonButton,
  IonIcon,
  IonFab,
  IonFabButton,
  IonSegment,
  IonSegmentButton,
  IonLabel
} from '@ionic/react';
import { 
  settingsOutline,
  addOutline,
  pricetagOutline,
  cartOutline,
  trendingUpOutline
} from 'ionicons/icons';
import { DataSharingConsent } from '../components/DataSharingConsent';
import { GroceryListOptimizer } from '../components/GroceryListOptimizer';
import { OptimizedRoute, PrivacySettings } from '../types';

export const PriceInsightsPage: React.FC = () => {
  const [segment, setSegment] = useState<'list' | 'trends' | 'savings'>('list');
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [optimizedRoute, setOptimizedRoute] = useState<OptimizedRoute | null>(null);
  const [privacySettings, setPrivacySettings] = useState<PrivacySettings | null>(null);

  const handleOptimizationComplete = (route: OptimizedRoute) => {
    setOptimizedRoute(route);
    setSegment('savings');
  };

  const handleConsentUpdate = (settings: PrivacySettings) => {
    setPrivacySettings(settings);
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Price Intelligence</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => setShowPrivacyModal(true)}>
              <IonIcon icon={settingsOutline} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
        <IonToolbar>
          <IonSegment value={segment} onIonChange={e => setSegment(e.detail.value as any)}>
            <IonSegmentButton value="list">
              <IonLabel>
                <IonIcon icon={cartOutline} />
                Smart List
              </IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="trends">
              <IonLabel>
                <IonIcon icon={trendingUpOutline} />
                Price Trends
              </IonLabel>
            </IonSegmentButton>
            <IonSegmentButton value="savings">
              <IonLabel>
                <IonIcon icon={pricetagOutline} />
                Savings
              </IonLabel>
            </IonSegmentButton>
          </IonSegment>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        {segment === 'list' && (
          <GroceryListOptimizer onOptimizationComplete={handleOptimizationComplete} />
        )}

        {segment === 'trends' && (
          <div className="ion-padding">
            <h2>Price Trends</h2>
            <p>Price trend analysis coming soon...</p>
          </div>
        )}

        {segment === 'savings' && (
          <div className="ion-padding">
            <h2>Your Savings</h2>
            {optimizedRoute ? (
              <div>
                <p>Total Savings: ${optimizedRoute.totalSavings.toFixed(2)}</p>
                <p>Savings Percentage: {optimizedRoute.savingsPercent.toFixed(1)}%</p>
                <p>Optimal Stores: {optimizedRoute.stores.length}</p>
                <p>Total Distance: {optimizedRoute.totalDistance.toFixed(1)} miles</p>
                <p>Estimated Time: {optimizedRoute.totalTime} minutes</p>
              </div>
            ) : (
              <p>Optimize your grocery list to see potential savings</p>
            )}
          </div>
        )}

        <DataSharingConsent
          isOpen={showPrivacyModal}
          onDismiss={() => setShowPrivacyModal(false)}
          onConsentUpdate={handleConsentUpdate}
        />
      </IonContent>

      <IonFab vertical="bottom" horizontal="end" slot="fixed">
        <IonFabButton>
          <IonIcon icon={addOutline} />
        </IonFabButton>
      </IonFab>
    </IonPage>
  );
};