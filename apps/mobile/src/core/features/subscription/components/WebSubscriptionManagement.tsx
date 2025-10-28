/**
 * Web Subscription Management Component
 * Handles Stripe subscriptions for the web version
 */

import React, { useEffect, useState } from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonBadge,
  IonSpinner,
  IonText,
  IonList,
  IonGrid,
  IonRow,
  IonCol,
  IonAlert,
} from '@ionic/react';
import {
  checkmarkCircle,
  closeCircle,
  card,
  timeOutline,
  barChartOutline,
  peopleOutline,
  globeOutline,
} from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { PREMIUM_FEATURES } from '@my-eb-app/shared';
import { subscriptionService } from '../services/SubscriptionService';
import type { SubscriptionTier } from '../types';

interface SubscriptionStatus {
  tier: SubscriptionTier;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  features: {
    aiAssistant: boolean;
    advancedCharts: boolean;
    dataExport: boolean;
    priceIntelligence: boolean;
    unlimitedBudgets: boolean;
    receiptScanning: boolean;
  };
  billing?: {
    nextBillingDate?: Date;
    priceId?: string;
  };
}

/**
 * Maps icon string identifiers to actual ionicon objects
 */
const getIconForFeature = (iconName: string): string | undefined => {
  const iconMap: Record<string, string> = {
    'time-outline': timeOutline,
    'bar-chart-outline': barChartOutline,
    'people-outline': peopleOutline,
    'globe-outline': globeOutline,
  };
  return iconMap[iconName];
};

export const WebSubscriptionManagement: React.FC = () => {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSuccessAlert, setShowSuccessAlert] = useState(false);
  const [showCancelAlert, setShowCancelAlert] = useState(false);

  useEffect(() => {
    // Subscribe to subscription status changes
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((newStatus) => {
        setStatus(newStatus);
      });

    // Subscribe to loading state
    const loadingSubscription = subscriptionService
      .isLoading()
      .subscribe((isLoading) => {
        setLoading(isLoading);
      });

    // Subscribe to error state
    const errorSubscription = subscriptionService
      .getError()
      .subscribe((errorMessage) => {
        setError(errorMessage);
      });

    // Initial fetch with error handling
    // Note: refreshSubscriptionStatus doesn't actually fetch anything, it's using real-time updates
    // The loading state is managed by the subscription service itself
    subscriptionService.refreshSubscriptionStatus().catch((err) => {
      console.error('Failed to fetch subscription status:', err);
      setError(
        `Failed to load subscription status: ${err.message || 'Unknown error'}`,
      );
    });

    // Check URL params for success/cancel
    const urlParams = new URLSearchParams(window.location.search);

    if (urlParams.get('success') === 'true') {
      setShowSuccessAlert(true);
      // Refresh subscription status after successful checkout
      setTimeout(() => {
        subscriptionService.refreshSubscriptionStatus();
      }, 2000);
    } else if (urlParams.get('canceled') === 'true') {
      setShowCancelAlert(true);
    }

    return () => {
      subscription.unsubscribe();
      loadingSubscription.unsubscribe();
      errorSubscription.unsubscribe();
    };
  }, []);

  const getPremiumFeatures = () => {
    // Map the shared features to include runtime availability status
    return PREMIUM_FEATURES.map((feature) => ({
      ...feature,
      available: status?.tier === 'premium' || false,
    }));
  };

  if (loading) {
    return (
      <IonCard>
        <IonCardContent className="ion-text-center ion-padding">
          <IonSpinner name="crescent" />
          <IonText>
            <p>Loading subscription status...</p>
          </IonText>
        </IonCardContent>
      </IonCard>
    );
  }

  const isPremium = status?.tier === 'premium';

  return (
    <>
      {/* Status Card */}
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <IonIcon icon={card} />
              <span>Subscription Status</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            <IonItem>
              <IonLabel>
                <h3>Current Plan</h3>
                <p>{isPremium ? 'Essential Budget Premium' : 'Free Plan'}</p>
              </IonLabel>
              <IonBadge color={isPremium ? 'success' : 'medium'} slot="end">
                {isPremium ? 'Premium' : 'Free'}
              </IonBadge>
            </IonItem>

            {isPremium && (
              <>
                {status?.billing?.nextBillingDate && (
                  <IonItem>
                    <IonLabel>
                      <h3>Next Billing Date</h3>
                      <p>
                        {new Date(
                          status.billing.nextBillingDate,
                        ).toLocaleDateString()}
                      </p>
                    </IonLabel>
                  </IonItem>
                )}

                {status?.cancelAtPeriodEnd && (
                  <IonItem>
                    <IonLabel>
                      <h3>Cancellation</h3>
                      <p>Will cancel at period end</p>
                    </IonLabel>
                    <IonIcon icon={closeCircle} color="warning" slot="end" />
                  </IonItem>
                )}
              </>
            )}
          </IonList>
          {error && (
            <div
              style={{
                marginTop: '16px',
                padding: '12px',
                backgroundColor: '#ffebee',
                borderRadius: '8px',
                border: '1px solid #ef5350',
                color: '#c62828',
              }}
            >
              <strong>Error:</strong> {error}
            </div>
          )}
          {/* Beta Notice */}
          <div style={{ marginTop: '20px', textAlign: 'center' }}>
            <IonText color="medium">
              <p style={{ fontStyle: 'italic' }}>
                Subscription management will be available here after the beta period.
              </p>
            </IonText>
          </div>
        </IonCardContent>
      </IonCard>

      {/* Features Card */}
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            {isPremium ? 'Your Premium Features' : 'Premium Features'}
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          {!isPremium && (
            <IonText color="medium">
              <p>Upgrade to Premium to unlock these powerful features:</p>
            </IonText>
          )}

          <div style={{ padding: 0 }}>
            {getPremiumFeatures().map((feature) => {
              const iconComponent = getIconForFeature(feature.icon);
              const isCustomBot = feature.icon === 'bot';

              return (
                <div
                  key={feature.id}
                  style={{
                    display: 'flex',
                    gap: '1rem',
                    marginTop: '1rem',
                    alignItems: 'flex-start',
                  }}
                >
                  <div
                    style={{
                      fontSize: '2rem',
                      display: 'flex',
                      alignItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    {isCustomBot ? (
                      <Bot
                        size="1em"
                        color={
                          feature.available
                            ? 'var(--ion-color-success)'
                            : 'var(--ion-color-medium)'
                        }
                      />
                    ) : iconComponent ? (
                      <IonIcon
                        icon={iconComponent}
                        color={feature.available ? 'success' : 'medium'}
                        style={{ fontSize: '1em' }}
                      />
                    ) : null}
                  </div>
                  <div style={{ flex: 1 }}>
                    <IonText color={feature.available ? undefined : 'medium'}>
                      <h3 style={{ margin: '0 0 4px 0', fontWeight: 600 }}>
                        {feature.name}
                        {/* {feature.available && (
                          <IonIcon
                            icon={checkmarkCircle}
                            color="success"
                            style={{
                              marginLeft: '0.5em',
                              position: 'relative',
                              top: '-3px',
                              fontSize: '1em',
                              verticalAlign: 'middle',
                            }}
                          />
                        )} */}
                      </h3>
                      <p style={{ margin: 0 }}>{feature.description}</p>
                    </IonText>
                  </div>
                </div>
              );
            })}
          </div>

          <IonText color="medium">
            <p
              style={{
                fontStyle: 'italic',
                textAlign: 'center',
                marginTop: '20px',
              }}
            >
              More exciting premium features are on the roadmap!
            </p>
          </IonText>
        </IonCardContent>
      </IonCard>

      {/* Success Alert */}
      <IonAlert
        isOpen={showSuccessAlert}
        onDidDismiss={() => setShowSuccessAlert(false)}
        header="Welcome to Premium!"
        message="Your subscription has been activated. All premium features are now available."
        buttons={['Awesome!']}
      />

      {/* Cancel Alert */}
      <IonAlert
        isOpen={showCancelAlert}
        onDidDismiss={() => setShowCancelAlert(false)}
        header="Checkout Cancelled"
        message="Your checkout was cancelled. You can upgrade anytime to unlock premium features."
        buttons={['OK']}
      />
    </>
  );
};
