/**
 * PriceInsightsPage
 * Main page for price intelligence and grocery optimization
 */

import React, { useState, useMemo } from 'react';
import {
  IonPage,
  IonContent,
  IonFab,
  IonFabButton,
  IonSegment,
  IonSegmentButton,
  IonLabel,
} from '@ionic/react';
import {
  settingsOutline,
  addOutline,
  pricetagOutline,
  cartOutline,
  trendingUpOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { DataSharingConsent } from '../components/DataSharingConsent';
import { GroceryListOptimizer } from '../components/GroceryListOptimizer';
import { OptimizedRoute, PrivacySettings } from '../types';
import { NumberUtils } from '@/core/utils/NumberUtils';

export const PriceInsightsPage: React.FC = () => {
  const [segment, setSegment] = useState<'list' | 'trends' | 'savings'>('list');
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [optimizedRoute, setOptimizedRoute] = useState<OptimizedRoute | null>(
    null,
  );
  const setPrivacySettings = useState<PrivacySettings | null>(null)[1];

  const handleOptimizationComplete = (route: OptimizedRoute) => {
    setOptimizedRoute(route);
    setSegment('savings');
  };

  const handleConsentUpdate = (settings: PrivacySettings) => {
    setPrivacySettings(settings);
  };

  const rightItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'settings',
        icon: settingsOutline,
        label: 'Privacy Settings',
        onClick: () => setShowPrivacyModal(true),
      },
    ],
    [],
  );

  const segmentContent = (
    <IonSegment
      value={segment}
      onIonChange={(e) =>
        setSegment(e.detail.value as 'list' | 'trends' | 'savings')
      }
    >
      <IonSegmentButton value="list">
        <IonLabel>
          <Icon ionIcon={cartOutline} />
          Smart List
        </IonLabel>
      </IonSegmentButton>
      <IonSegmentButton value="trends">
        <IonLabel>
          <Icon ionIcon={trendingUpOutline} />
          Price Trends
        </IonLabel>
      </IonSegmentButton>
      <IonSegmentButton value="savings">
        <IonLabel>
          <Icon ionIcon={pricetagOutline} />
          Savings
        </IonLabel>
      </IonSegmentButton>
    </IonSegment>
  );

  return (
    <IonPage>
      <EBToolbar title="Price Intelligence" rightItems={rightItems} />
      <EBToolbar centerContent={segmentContent} />

      <IonContent>
        {segment === 'list' && (
          <GroceryListOptimizer
            onOptimizationComplete={handleOptimizationComplete}
          />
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
                <p>
                  Total Savings:{' '}
                  {NumberUtils.formatCurrency(
                    optimizedRoute.totalSavings,
                    'USD',
                  )}
                </p>
                <p>
                  Savings Percentage: {optimizedRoute.savingsPercent.toFixed(1)}
                  %
                </p>
                <p>Optimal Stores: {optimizedRoute.stores.length}</p>
                <p>
                  Total Distance: {optimizedRoute.totalDistance.toFixed(1)}{' '}
                  miles
                </p>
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
          <Icon ionIcon={addOutline} />
        </IonFabButton>
      </IonFab>
    </IonPage>
  );
};
