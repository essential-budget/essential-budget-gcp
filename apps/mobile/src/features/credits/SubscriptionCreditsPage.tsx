/**
 * SubscriptionCreditsPage - Shows subscription status and credit balance
 *
 * Features:
 * - Subscription status (Premium or Free)
 * - Total credit balance with large display
 * - Expiring credits warning
 * - List of all credit packs with details
 * - Purchase button to open modal
 */

import React, { useState } from 'react';
import {
  IonPage,
  IonContent,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonText,
  IonBadge,
  IonSpinner,
  IonNote,
} from '@ionic/react';
import {
  sparkles,
  checkmarkCircle,
  alertCircle,
  timeOutline,
  cardOutline,
  shieldCheckmarkOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { useCreditBalance, PurchaseCreditsModal } from '@/features/credits';
import { useSubscription } from '@/core/features/user-account/hooks/useSubscription';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import { ROUTES } from '@/core/features/app/Routes';
import './SubscriptionCreditsPage.scss';

/**
 * Format a date string for display
 */
function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Get human-readable label for pack source
 */
function getSourceLabel(source: string): string {
  switch (source) {
    case 'purchase':
      return 'Purchased';
    case 'premium_signup_bonus':
      return 'Signup bonus';
    case 'promotion':
      return 'Promotional';
    case 'refund_adjustment':
      return 'Adjustment';
    default:
      return 'Credits';
  }
}

export function SubscriptionCreditsPage() {
  const { balance, isLoading: isLoadingCredits } = useCreditBalance();
  const { subscriptionInfo, hasActiveSubscription, isLoading: isLoadingSub } = useSubscription();
  const [showPurchaseModal, setShowPurchaseModal] = useState(false);

  // Calculate credits expiring soon
  const expiringPacks = balance?.packs.filter((pack) => {
    const daysUntil = Math.ceil(
      (new Date(pack.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
    );
    return daysUntil <= CREDIT_CONSTANTS.EXPIRING_SOON_DAYS && daysUntil > 0;
  }) ?? [];

  const totalExpiringSoon = expiringPacks.reduce(
    (sum, p) => sum + p.creditsRemaining,
    0
  );

  const isLoading = isLoadingCredits || isLoadingSub;

  return (
    <IonPage className="subscription-credits-page">
      <AppHeader featureName="Subscription & Credits" />

      <IonContent>
        {isLoading ? (
          <div className="loading-container">
            <IonSpinner />
            <IonText color="medium">Loading...</IonText>
          </div>
        ) : (
          <>
            {/* Subscription Card */}
            <IonCard className="subscription-card">
              <IonCardHeader>
                <IonCardTitle>
                  <Icon ionIcon={shieldCheckmarkOutline} />
                  Subscription
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                {hasActiveSubscription ? (
                  <div className="subscription-status premium">
                    <div className="status-header">
                      <Icon ionIcon={checkmarkCircle} color="var(--ion-color-success)" />
                      <div className="status-info">
                        <IonText>
                          <strong>Premium</strong>
                        </IonText>
                        {subscriptionInfo?.expiryDate && (
                          <IonNote>
                            Renews {new Date(subscriptionInfo.expiryDate).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </IonNote>
                        )}
                      </div>
                    </div>
                    <IonButton fill="outline" size="small" routerLink={ROUTES.USER_BILLING}>
                      Manage
                    </IonButton>
                  </div>
                ) : (
                  <div className="subscription-status free">
                    <IonText color="medium">
                      You're on the Free plan. Upgrade to Premium for AI themes,
                      shared budgets, bank linking, and 100 free icon credits.
                    </IonText>
                    <IonButton expand="block" routerLink={ROUTES.USER_BILLING}>
                      Upgrade to Premium
                    </IonButton>
                  </div>
                )}
              </IonCardContent>
            </IonCard>

            {/* Credits Card */}
            <IonCard className="credits-card">
              <IonCardHeader>
                <IonCardTitle>
                  <Icon ionIcon={sparkles} />
                  Icon Generation Credits
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <div className="credits-summary">
                  <div className="total-credits">
                    <span className="number">
                      {balance?.total.toLocaleString() ?? 0}
                    </span>
                    <span className="label">credits available</span>
                  </div>

                  {/* Expiring soon warning */}
                  {totalExpiringSoon > 0 && (
                    <div className="expiring-warning">
                      <Icon ionIcon={alertCircle} color="var(--ion-color-warning)" />
                      <IonText color="warning">
                        {totalExpiringSoon.toLocaleString()} credits expiring
                        within {CREDIT_CONSTANTS.EXPIRING_SOON_DAYS} days
                      </IonText>
                    </div>
                  )}

                  <IonButton
                    expand="block"
                    onClick={() => setShowPurchaseModal(true)}
                  >
                    <Icon ionIcon={cardOutline} slot="start" />
                    Purchase Credits
                  </IonButton>
                </div>
              </IonCardContent>
            </IonCard>

            {/* Credit Packs List */}
            {balance && balance.packs.length > 0 && (
              <IonCard className="packs-card">
                <IonCardHeader>
                  <IonCardTitle>Credit Packs</IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <IonList>
                    {balance.packs.map((pack) => {
                      const daysUntil = Math.ceil(
                        (new Date(pack.expiresAt).getTime() - Date.now()) /
                          (1000 * 60 * 60 * 24)
                      );
                      const isExpiring = daysUntil <= CREDIT_CONSTANTS.EXPIRING_SOON_DAYS;
                      const sourceLabel = getSourceLabel(pack.src);

                      return (
                        <IonItem key={pack.id} className="pack-item">
                          <Icon ionIcon={sparkles} slot="start" color="var(--ion-color-primary)" />
                          <IonLabel>
                            <h2>
                              {pack.creditsRemaining.toLocaleString()} /{' '}
                              {pack.creditsPurchased.toLocaleString()} remaining
                            </h2>
                            <p>
                              {sourceLabel}
                              {pack.amtPaid > 0 && ` • $${pack.amtPaid.toFixed(2)}`}
                              {' • '}
                              {formatDate(pack.purchasedAt)}
                            </p>
                          </IonLabel>
                          <div slot="end" className="pack-expiry">
                            <IonBadge color={isExpiring ? 'warning' : 'medium'}>
                              <Icon ionIcon={timeOutline} />
                              {daysUntil}d
                            </IonBadge>
                          </div>
                        </IonItem>
                      );
                    })}
                  </IonList>
                </IonCardContent>
              </IonCard>
            )}

            {/* Empty state */}
            {balance && balance.packs.length === 0 && (
              <div className="empty-state">
                <Icon ionIcon={sparkles} />
                <IonText>
                  <h3>No credits yet</h3>
                  <p>Purchase credits to start generating custom icons.</p>
                </IonText>
              </div>
            )}

            {/* Info section */}
            <div className="info-section">
              <h4>How Credits Work</h4>
              <ul>
                <li>1 credit = 1 AI icon generation</li>
                <li>Credits expire 90 days after purchase</li>
                <li>Oldest credits are used first</li>
                <li>Premium subscribers get 100 free credits on signup</li>
              </ul>
            </div>
          </>
        )}
      </IonContent>

      <PurchaseCreditsModal
        isOpen={showPurchaseModal}
        onClose={() => setShowPurchaseModal(false)}
      />
    </IonPage>
  );
}

export default SubscriptionCreditsPage;
