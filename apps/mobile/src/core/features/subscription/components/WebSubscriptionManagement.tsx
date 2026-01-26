/**
 * Web Subscription Management Component
 * Handles Stripe subscriptions for the web version
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonButton,
  IonItem,
  IonLabel,
  IonBadge,
  IonSpinner,
  IonText,
  IonList,
  IonAlert,
  IonToast,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import {
  closeCircleOutline,
  cardOutline,
  timeOutline,
  barChartOutline,
  peopleOutline,
  globeOutline,
  cartOutline,
  settingsOutline,
  trendingUpOutline,
  colorPaletteOutline,
} from 'ionicons/icons';
import { Landmark } from 'lucide-react';
import { PREMIUM_FEATURES } from '@my-eb-app/shared';
import { subscriptionService } from '../services/SubscriptionService';
import { paymentService } from '@/core/services/payment';
import { auth } from '@/core/config/firebase-config';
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
    'trending-up-outline': trendingUpOutline,
    'color-palette-outline': colorPaletteOutline,
  };
  return iconMap[iconName];
};

export const WebSubscriptionManagement: React.FC = () => {
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSuccessAlert, setShowSuccessAlert] = useState(false);
  const [showCancelAlert, setShowCancelAlert] = useState(false);
  const [showErrorToast, setShowErrorToast] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);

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

  const handleManageSubscription = async () => {
    try {
      await paymentService.openManagementPortal();
    } catch (error) {
      console.error('Error redirecting to portal:', error);
      setErrorMessage(
        'Failed to open subscription management. Please try again.',
      );
      setShowErrorToast(true);
    }
  };

  const handleSubscribe = useCallback(async () => {
    const priceId = import.meta.env.VITE_PADDLE_PREMIUM_PRICE_ID;
    if (!priceId) {
      setErrorMessage('Subscription is not configured. Please try again later.');
      setShowErrorToast(true);
      return;
    }

    const user = auth.currentUser;
    if (!user || !user.email) {
      setErrorMessage('Please sign in to subscribe.');
      setShowErrorToast(true);
      return;
    }

    setIsCheckoutLoading(true);

    try {
      // Initialize Paddle if not already done
      if (!paymentService.isInitialized()) {
        await paymentService.initialize();
      }

      // Open checkout overlay
      paymentService.openCheckout(
        priceId,
        user.email,
        user.uid,
        async (event) => {
          if (event.type === 'completed' && event.transactionId) {
            // Wait for subscription to be activated
            const result = await paymentService.waitForSubscriptionCompletion(event.transactionId);
            setIsCheckoutLoading(false);

            if (result.success) {
              setShowSuccessAlert(true);
              subscriptionService.refreshSubscriptionStatus();
            } else {
              setErrorMessage(result.error || 'Subscription activation failed. Please refresh the page.');
              setShowErrorToast(true);
            }
          } else if (event.type === 'closed') {
            setIsCheckoutLoading(false);
          } else if (event.type === 'error') {
            setIsCheckoutLoading(false);
            setErrorMessage(event.error || 'Checkout failed. Please try again.');
            setShowErrorToast(true);
          }
        }
      );
    } catch (error) {
      setIsCheckoutLoading(false);
      console.error('Error opening checkout:', error);
      setErrorMessage('Failed to open checkout. Please try again.');
      setShowErrorToast(true);
    }
  }, []);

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
              <Icon ionIcon={cardOutline} size="1.25rem" />
              <span>Subscription Status</span>
            </div>
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            <IonItem>
              <IonLabel>
                <h3>Free Plan</h3>
              </IonLabel>
              {!isPremium && (
                <IonBadge color="primary" slot="end">
                  Current Plan
                </IonBadge>
              )}
            </IonItem>

            <IonItem>
              <IonLabel>
                <h3>Premium Plan</h3>
                <p>$9.99 per month</p>
              </IonLabel>
              {isPremium && (
                <IonBadge color="success" slot="end">
                  Current Plan
                </IonBadge>
              )}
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
                    <Icon ionIcon={closeCircleOutline} color="var(--ion-color-warning)" slot="end" />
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
                backgroundColor: 'var(--ion-color-danger-tint)',
                borderRadius: '8px',
                border: '1px solid var(--ion-color-danger)',
                color: 'var(--ion-color-danger-shade)',
              }}
            >
              <strong>Error:</strong> {error}
            </div>
          )}
          {/* Subscription Management Actions */}
          <div
            style={{
              marginTop: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
            }}
          >
            {!isPremium ? (
              <IonButton
                expand="block"
                color="primary"
                onClick={handleSubscribe}
                disabled={isCheckoutLoading}
              >
                {isCheckoutLoading ? (
                  <IonSpinner name="crescent" slot="start" />
                ) : (
                  <Icon ionIcon={cartOutline} slot="start" />
                )}
                {isCheckoutLoading ? 'Processing...' : 'Subscribe to Premium'}
              </IonButton>
            ) : (
              <IonButton
                expand="block"
                fill="outline"
                onClick={handleManageSubscription}
              >
                <Icon ionIcon={settingsOutline} slot="start" />
                Manage Subscription
              </IonButton>
            )}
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
              const isCustomIcon =
                feature.icon === 'eb-pig' || feature.icon === 'landmark';
              const iconColor = feature.available
                ? 'var(--ion-color-success)'
                : 'var(--ion-color-medium)';

              // Render custom icon based on type
              let customIcon = null;
              if (feature.icon === 'eb-pig') {
                customIcon = (
                  <Icon
                    src="/eb-pig.svg?v=1"
                    size="2rem"
                    color={iconColor}
                  />
                );
              } else if (feature.icon === 'landmark') {
                customIcon = (
                  <Landmark
                    style={{ width: '2rem', height: '2rem' }}
                    color={iconColor}
                    strokeWidth={1.5}
                  />
                );
              }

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
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '2rem',
                      height: '2rem',
                      flexShrink: 0,
                    }}
                  >
                    {isCustomIcon ? (
                      customIcon
                    ) : iconComponent ? (
                      <Icon
                        ionIcon={iconComponent}
                        color={feature.available ? 'var(--ion-color-success)' : 'var(--ion-color-medium)'}
                        size="2rem"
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
            ></p>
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

      {/* Error Toast */}
      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message={errorMessage}
        duration={5000}
        color="danger"
        position="top"
      />
    </>
  );
};
