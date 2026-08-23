/**
 * Subscription Management Component
 * Handles Paddle subscriptions for the web/PWA app.
 */

import React, { useEffect, useState } from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonSpinner,
  IonText,
  IonList,
  IonAlert,
  IonToast,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import {
  closeCircleOutline,
  cardOutline,
  timeOutline,
  barChartOutline,
  peopleOutline,
  globeOutline,
  openOutline,
  trendingUpOutline,
  colorPaletteOutline,
  receiptOutline,
  syncOutline,
  imagesOutline,
} from 'ionicons/icons';
import { Landmark } from 'lucide-react';
import { DateUtils, PREMIUM_FEATURES } from '@my-eb-app/shared';
import { subscriptionService } from '../services/SubscriptionService';
import { paymentService } from '@/core/services/payment';
import type { SubscriptionTier } from '../types';
import { SubscribeToPremiumModal } from './SubscribeToPremiumModal';
import { CreditsDisplay } from './CreditsDisplay';
import { PurchaseCreditsModal, AddAiCreditsModal } from '@/features/credits';
import { usePlaidAccounts } from '@/features/plaid';
import { PlaidCancellationWarning } from './PlaidCancellationWarning';
import './SubscriptionManagement.scss';

interface SubscriptionStatus {
  tier: SubscriptionTier;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  features: {
    aiAssistant: boolean;
    advancedCharts: boolean;
    priceIntelligence: boolean;
    unlimitedBudgets: boolean;
  };
  billing?: {
    nextBillingDate?: Date;
    priceId?: string;
  };
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
}

/**
 * Maps icon string identifiers to actual ionicon objects. Exported so the
 * test can pin that EVERY `PREMIUM_FEATURES` icon resolves: an unmapped name
 * renders a silent blank box next to the feature (receipt-outline and
 * images-outline shipped that way), which no render assertion ever caught.
 */
export const getIconForFeature = (iconName: string): string | undefined => {
  const iconMap: Record<string, string> = {
    'time-outline': timeOutline,
    'bar-chart-outline': barChartOutline,
    'people-outline': peopleOutline,
    'globe-outline': globeOutline,
    'trending-up-outline': trendingUpOutline,
    'color-palette-outline': colorPaletteOutline,
    'receipt-outline': receiptOutline,
    'sync-outline': syncOutline,
    'images-outline': imagesOutline,
  };
  return iconMap[iconName];
};

export const SubscriptionManagement: React.FC = () => {
  const dateFormat = useDateFormatPreference();
  const [status, setStatus] = useState<SubscriptionStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCancelAlert, setShowCancelAlert] = useState(false);
  const [showErrorToast, setShowErrorToast] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);
  const [showAddAiCreditsModal, setShowAddAiCreditsModal] = useState(false);
  const [showPurchaseCreditsModal, setShowPurchaseCreditsModal] =
    useState(false);

  const { hasConnectedAccounts } = usePlaidAccounts();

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

    // Check URL params for cancel (redirect from external checkout)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('canceled') === 'true') {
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

  const isPremium = status?.tier === 'premium';

  // Render loading state inline to avoid unmounting modals
  const renderMainContent = () => {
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

    return (
      <>
        {/* Status Card */}
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>
              <div
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <Icon ionIcon={cardOutline} size="1.25rem" />
                <span>Subscription Status</span>
              </div>
            </IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonList>
              <IonItem
                lines={
                  isPremium && status?.manualPremiumOverride !== true
                    ? 'inset'
                    : 'none'
                }
              >
                <IonLabel>
                  <h3>
                    {isPremium
                      ? status?.manualPremiumOverride === true
                        ? 'Complimentary Premium'
                        : 'Premium Plan'
                      : 'Free Plan'}
                  </h3>
                  {isPremium && status?.manualPremiumOverride !== true && (
                    <p>$11.99 per month</p>
                  )}
                  {isPremium &&
                    status?.manualPremiumOverride === true &&
                    status?.manualPremiumReason && (
                      <p>{status.manualPremiumReason}</p>
                    )}
                </IonLabel>
              </IonItem>

              {isPremium && status?.manualPremiumOverride !== true && (
                <IonItem lines="none">
                  <IonLabel>
                    <h3>Next Billing Date</h3>
                    <p>
                      {status?.billing?.nextBillingDate
                        ? DateUtils.formatDate(
                            new Date(status.billing.nextBillingDate),
                            dateFormat,
                          )
                        : 'Not available'}
                    </p>
                  </IonLabel>
                </IonItem>
              )}

              {isPremium &&
                status?.manualPremiumOverride !== true &&
                status?.cancelAtPeriodEnd && (
                  <IonItem>
                    <IonLabel>
                      <h3>Cancellation</h3>
                      {/* D-011: name the stop date instead of making the
                          user infer it from Next Billing Date. */}
                      <p>
                        {status?.billing?.nextBillingDate
                          ? `Will cancel on ${DateUtils.formatDate(
                              new Date(status.billing.nextBillingDate),
                              dateFormat,
                            )}`
                          : 'Will cancel at period end'}
                      </p>
                    </IonLabel>
                    <Icon
                      ionIcon={closeCircleOutline}
                      color="var(--ion-color-warning)"
                      slot="end"
                    />
                  </IonItem>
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
            {/* Credits Display */}

            <CreditsDisplay
              onSubscribeClick={() => setShowSubscribeModal(true)}
              onPurchaseCreditsClick={() => setShowPurchaseCreditsModal(true)}
              onAddAiCreditsClick={() => setShowAddAiCreditsModal(true)}
              variant="card"
              showIcons={true}
            />

            {/* Subscription Management Actions */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              {/* {!isPremium && (
              <IonButton
                expand="block"
                color="primary"
                onClick={() => setShowSubscribeModal(true)}
              >
                <Icon ionIcon={cartOutline} slot="start" />
                Subscribe to Premium
              </IonButton>
            )} */}
              {isPremium && status?.manualPremiumOverride !== true && (
                <>
                  {hasConnectedAccounts && <PlaidCancellationWarning />}
                  <a
                    onClick={handleManageSubscription}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '6px',
                      color: 'var(--ion-color-primary)',
                      cursor: 'pointer',
                      fontSize: '0.95rem',
                      padding: '8px 0',
                    }}
                  >
                    Manage Subscription
                    <Icon ionIcon={openOutline} size="1rem" />
                  </a>
                </>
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
                const iconColor = 'var(--ion-color-medium)';

                // Render custom icon based on type
                let customIcon = null;
                if (feature.icon === 'eb-pig') {
                  customIcon = (
                    <Icon src="/eb-pig.svg?v=1" size="2rem" color={iconColor} />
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
                          color={iconColor}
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
      </>
    );
  };

  return (
    <div className="subscription-management">
      {renderMainContent()}

      {/* Modals rendered outside loading check to preserve state during refreshes */}
      <SubscribeToPremiumModal
        isOpen={showSubscribeModal}
        onClose={() => setShowSubscribeModal(false)}
      />

      <PurchaseCreditsModal
        isOpen={showPurchaseCreditsModal}
        onClose={() => setShowPurchaseCreditsModal(false)}
      />

      <AddAiCreditsModal
        isOpen={showAddAiCreditsModal}
        onClose={() => setShowAddAiCreditsModal(false)}
      />

      <IonAlert
        isOpen={showCancelAlert}
        onDidDismiss={() => setShowCancelAlert(false)}
        header="Checkout Cancelled"
        message="Your checkout was cancelled. You can upgrade anytime to unlock premium features."
        buttons={['OK']}
      />

      <IonToast
        isOpen={showErrorToast}
        onDidDismiss={() => setShowErrorToast(false)}
        message={errorMessage}
        duration={5000}
        color="danger"
        position="top"
      />
    </div>
  );
};
