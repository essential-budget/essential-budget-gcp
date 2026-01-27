import React from 'react';
import { IonProgressBar, IonButton, IonSpinner } from '@ionic/react';
import { sparklesOutline, brushOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useCreditBalance } from '@/features/credits';
import { useSubscription } from '@/core/features/user-account/hooks/useSubscription';
import './CreditsDisplay.scss';

interface CreditsDisplayProps {
  /** Callback when subscribe button is clicked */
  onSubscribeClick: () => void;
  /** Callback when buy/refill icon credits button is clicked */
  onPurchaseCreditsClick: () => void;
  /** Whether a subscription purchase is in progress (for native IAP) */
  isPurchasing?: boolean;
  /** Visual variant - 'compact' for hamburger menu, 'card' for billing page */
  variant?: 'compact' | 'card';
  /** Whether to show icons on the left */
  showIcons?: boolean;
}

/**
 * Reusable component that displays:
 * 1. Premium Subscriber Credits (AI quota) with progress bar or subscribe button
 * 2. Icon Credits with progress bar or buy/refill button
 */
export const CreditsDisplay: React.FC<CreditsDisplayProps> = ({
  onSubscribeClick,
  onPurchaseCreditsClick,
  isPurchasing = false,
  variant = 'compact',
  showIcons = true,
}) => {
  const { aiQuota } = useAuth();
  const { hasActiveSubscription } = useSubscription();
  const {
    balance: creditBalance,
    isLoading: creditsLoading,
    isLowBalance,
    isExpiringSoon,
    daysUntilExpiration,
  } = useCreditBalance();

  const isCard = variant === 'card';
  const containerClass = isCard ? 'credits-display credits-display--card' : 'credits-display';

  // Calculate icon credits totals
  const totalPurchased = creditBalance?.packs.reduce((sum, p) => sum + p.creditsPurchased, 0) ?? 0;
  const totalRemaining = creditBalance?.total ?? 0;
  const totalUsed = totalPurchased - totalRemaining;
  const percentUsed = totalPurchased > 0 ? (totalUsed / totalPurchased) * 100 : 0;

  return (
    <div className={containerClass}>
      {/* Premium Subscriber Credits */}
      <div className="credits-display__item">
        {showIcons && (
          <div className="credits-display__icon">
            <Icon ionIcon={sparklesOutline} />
          </div>
        )}
        <div className="credits-display__content">
          {hasActiveSubscription ? (
            <>
              <div className="credits-display__header">
                <span className="credits-display__label">Premium Subscriber Credits</span>
                <span className="credits-display__percent">
                  {aiQuota ? `${aiQuota.percentUsed}%` : '—'}
                </span>
              </div>
              <IonProgressBar
                value={aiQuota ? aiQuota.percentUsed / 100 : 0}
                color={
                  aiQuota && aiQuota.percentUsed >= 90
                    ? 'danger'
                    : aiQuota && aiQuota.percentUsed >= 70
                      ? 'warning'
                      : 'primary'
                }
                className="credits-display__progress"
              />
              <div className="credits-display__subtext">
                {aiQuota
                  ? `${Math.ceil(aiQuota.usedCents)} of ${aiQuota.limitCents} / month`
                  : 'Loading...'}
              </div>
            </>
          ) : (
            <div className="credits-display__row">
              <span className="credits-display__label">Premium Subscriber Credits</span>
              <IonButton
                size="small"
                fill="outline"
                onClick={onSubscribeClick}
                disabled={isPurchasing}
              >
                {isPurchasing ? <IonSpinner name="dots" /> : 'Subscribe'}
              </IonButton>
            </div>
          )}
        </div>
      </div>

      {/* Icon Generation Credits */}
      <div className="credits-display__item">
        {showIcons && (
          <div className="credits-display__icon">
            <Icon ionIcon={brushOutline} />
          </div>
        )}
        <div className="credits-display__content">
          {!creditsLoading && totalPurchased === 0 ? (
            <div className="credits-display__row">
              <span className="credits-display__label">Icon Credits</span>
              <IonButton
                size="small"
                fill="outline"
                onClick={onPurchaseCreditsClick}
              >
                Buy
              </IonButton>
            </div>
          ) : (
            <>
              <div className="credits-display__header">
                <span className="credits-display__label">Icon Credits</span>
                <IonButton
                  size="small"
                  fill="outline"
                  onClick={onPurchaseCreditsClick}
                >
                  Refill
                </IonButton>
              </div>
              <IonProgressBar
                value={percentUsed / 100}
                color={
                  isLowBalance
                    ? 'warning'
                    : percentUsed >= 90
                      ? 'danger'
                      : 'primary'
                }
                className="credits-display__progress"
              />
              <div className="credits-display__subtext">
                {creditsLoading
                  ? 'Loading...'
                  : `${totalUsed.toLocaleString()} of ${totalPurchased.toLocaleString()} used`}
                {isExpiringSoon && daysUntilExpiration !== null && ` · Exp ${daysUntilExpiration}d`}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
