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
  sparklesOutline,
  card,
  arrowForward,
  timeOutline,
  barChartOutline,
  peopleOutline,
  globeOutline,
} from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { PREMIUM_FEATURES } from '@my-eb-app/shared';
import { subscriptionService } from '../services/SubscriptionService';
import { stripeService } from '../services/StripeService';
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
  const [upgrading, setUpgrading] = useState(false);
  const [managing, setManaging] = useState(false);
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

    // Check URL params for Stripe redirect
    const urlParams = new URLSearchParams(window.location.search);
    const sessionId = urlParams.get('session_id');

    if (sessionId) {
      // Process checkout success with fallback
      setLoading(true);
      stripeService
        .processCheckoutSuccess(sessionId)
        .then(() => {
          setShowSuccessAlert(true);
          // Refresh subscription status
          return subscriptionService.refreshSubscriptionStatus();
        })
        .catch((err) => {
          console.error('Failed to process checkout:', err);
          // Still try to refresh status in case webhook worked
          subscriptionService.refreshSubscriptionStatus();
        })
        .finally(() => {
          setLoading(false);
          // Clean up URL
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname,
          );
        });
    } else if (urlParams.get('success') === 'true') {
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

  const handleUpgrade = async () => {
    setUpgrading(true);
    setError(null);

    try {
      // Get price ID from environment
      const priceId = import.meta.env.VITE_STRIPE_PRICE_ID;
      if (!priceId) {
        throw new Error('Stripe price ID not configured');
      }

      // Redirect to Stripe checkout
      await stripeService.redirectToCheckout(priceId);
    } catch (err) {
      console.error('Failed to start checkout:', err);
      setError(err instanceof Error ? err.message : 'Failed to start checkout');
    } finally {
      setUpgrading(false);
    }
  };

  const handleManageSubscription = async () => {
    console.log('[WebSubscriptionManagement] Starting manage subscription...');
    console.log('[WebSubscriptionManagement] Current status:', status);

    setManaging(true);
    setError(null);

    try {
      console.log(
        '[WebSubscriptionManagement] Calling stripeService.redirectToPortal()...',
      );
      // Redirect to Stripe customer portal
      await stripeService.redirectToPortal();
      console.log(
        '[WebSubscriptionManagement] Portal redirect should have happened (if we get here, something is wrong)',
      );
    } catch (err) {
      console.error(
        '[WebSubscriptionManagement] Failed to open customer portal:',
        err,
      );
      console.error('[WebSubscriptionManagement] Error type:', typeof err);
      console.error(
        '[WebSubscriptionManagement] Error instance:',
        err instanceof Error,
      );

      // Check if the error is due to missing subscription
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to open customer portal';
      console.log('[WebSubscriptionManagement] Error message:', errorMessage);

      if (
        errorMessage.includes('No subscription found') ||
        errorMessage.includes('404')
      ) {
        setError(
          'No active subscription found. Please subscribe first to access the customer portal.',
        );
      } else if (errorMessage.includes('No such customer')) {
        setError(
          'Your subscription data is outdated. Please contact support or create a new subscription.',
        );
      } else {
        setError(errorMessage);
      }
    } finally {
      // Always reset the managing state, even if there's an unexpected error
      console.log(
        '[WebSubscriptionManagement] Resetting managing state to false (in finally block)',
      );
      setManaging(false);
    }
  };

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
  const isActive = status?.status === 'active';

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
                <IonItem>
                  <IonLabel>
                    <h3>Status</h3>
                    <p>{status?.status}</p>
                  </IonLabel>
                  <IonIcon
                    icon={isActive ? checkmarkCircle : closeCircle}
                    color={isActive ? 'success' : 'danger'}
                    slot="end"
                  />
                </IonItem>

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

          {/* Action Buttons */}
          <div style={{ marginTop: '20px' }}>
            {!isPremium ? (
              <IonButton
                expand="block"
                color="primary"
                onClick={handleUpgrade}
                disabled={upgrading}
              >
                {upgrading ? (
                  <>
                    <IonSpinner name="dots" />
                    <span style={{ marginLeft: '8px' }}>Loading...</span>
                  </>
                ) : (
                  <>
                    <IonIcon icon={sparklesOutline} slot="start" />
                    Upgrade to Premium - $9.99/month
                  </>
                )}
              </IonButton>
            ) : (
              // Show manage button for premium users
              // If they don't have a Stripe subscription, they'll see an appropriate error
              <IonButton
                expand="block"
                fill="outline"
                onClick={handleManageSubscription}
                disabled={managing}
              >
                {managing ? (
                  <>
                    <IonSpinner name="dots" />
                    <span style={{ marginLeft: '8px' }}>Loading...</span>
                  </>
                ) : (
                  <>
                    <IonIcon icon={card} slot="start" />
                    Manage Subscription
                  </>
                )}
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
                        {feature.available && (
                          <IonIcon
                            icon={checkmarkCircle}
                            color="success"
                            style={{
                              marginLeft: '0.5em',
                              fontSize: '1em',
                              verticalAlign: 'middle',
                            }}
                          />
                        )}
                      </h3>
                      <p style={{ margin: 0 }}>
                        {feature.description}
                      </p>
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

          {!isPremium && (
            <IonButton
              expand="block"
              color="primary"
              onClick={handleUpgrade}
              disabled={upgrading}
              style={{ marginTop: '20px' }}
            >
              <IonIcon icon={arrowForward} slot="end" />
              Get Premium Now
            </IonButton>
          )}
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
