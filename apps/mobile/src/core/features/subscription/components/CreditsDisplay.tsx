import React from 'react';
import { IonProgressBar, IonButton, IonSpinner } from '@ionic/react';
import { diamondOutline, brushOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import InfoPopover from '@/core/components/InfoPopover';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useCreditBalance } from '@/features/credits';
import {
  ADD_AI_CREDITS_LABEL,
  AI_CREDITS_MONTHLY,
  aiCreditsMeterFromCents,
} from '@my-eb-app/shared';
import './CreditsDisplay.scss';

interface CreditsDisplayProps {
  /** Callback when subscribe button is clicked */
  onSubscribeClick: () => void;
  /** Callback when buy/refill icon credits button is clicked */
  onPurchaseCreditsClick: () => void;
  /** Callback when the "Add 500 AI Credits" button is clicked (D8). */
  onAddAiCreditsClick?: () => void;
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
  onAddAiCreditsClick,
  isPurchasing = false,
  variant = 'compact',
  showIcons = true,
}) => {
  const dateFormat = useDateFormatPreference();
  const { aiQuota, hasActiveSubscription, subscriptionInfo } = useAuth();
  const {
    balance: creditBalance,
    isLoading: creditsLoading,
    isLowBalance,
    isExpiringSoon,
    daysUntilExpiration,
  } = useCreditBalance();

  const isCard = variant === 'card';
  const containerClass = isCard
    ? 'credits-display credits-display--card'
    : 'credits-display';

  // Calculate icon credits totals
  const totalPurchased =
    creditBalance?.packs.reduce((sum, p) => sum + p.creditsPurchased, 0) ?? 0;
  const totalRemaining = creditBalance?.total ?? 0;
  const totalUsed = totalPurchased - totalRemaining;
  const percentUsed =
    totalPurchased > 0 ? (totalUsed / totalPurchased) * 100 : 0;

  // AI meter: internal cent state mapped to the user-facing credit view at
  // the display boundary (v2 pricing D7 - credits only, never dollars; the
  // shared mapping keeps used + remaining equal to the total). One combined
  // bar (owner decision D-P5b): the monthly allowance plus any purchased
  // rollover credits, divided at the monthly boundary. Monthly spends first,
  // so the fill crosses the divider only after the allowance is exhausted.
  const meter = aiQuota
    ? aiCreditsMeterFromCents(
        aiQuota.usedCents,
        aiQuota.limitCents,
        aiQuota.purchasedDrawnWindowCents ?? 0,
        aiQuota.purchasedBalanceCents ?? 0,
      )
    : null;
  const meterPercentUsed = meter ? meter.fillFraction * 100 : 0;
  // The purchase surface appears when the user is blocked (D8): no monthly
  // headroom left and no purchased balance to fall back on.
  const showAddAiCredits =
    Boolean(onAddAiCreditsClick) &&
    meter !== null &&
    meter.creditsRemaining === 0;

  return (
    <div className={containerClass}>
      {/* Premium Subscriber Credits */}
      <div className="credits-display__item">
        {showIcons && (
          <div className="credits-display__icon">
            <Icon ionIcon={diamondOutline} />
          </div>
        )}
        <div className="credits-display__content">
          {hasActiveSubscription ? (
            <>
              <div className="credits-display__header">
                <span className="credits-display__label">
                  Premium Subscriber Credits
                  <InfoPopover
                    iconSize={16}
                    content={`Your ${AI_CREDITS_MONTHLY} monthly AI credits cover AI features like budget creation (~12 credits), theme generation (~2 credits), and receipt and recipe scans (~2 credits each). Resets monthly on the day your Premium started. Extra purchased credits are used after your monthly credits and never expire.`}
                  />
                </span>
                {showAddAiCredits && (
                  <IonButton
                    size="small"
                    fill="clear"
                    onClick={onAddAiCreditsClick}
                    data-testid="add-ai-credits-button"
                  >
                    {ADD_AI_CREDITS_LABEL}
                  </IonButton>
                )}
              </div>
              <div className="credits-display__progress-wrap">
                <IonProgressBar
                  value={meter ? meter.fillFraction : 0}
                  color={
                    meterPercentUsed >= 90
                      ? 'danger'
                      : meterPercentUsed >= 70
                        ? 'warning'
                        : 'primary'
                  }
                  className="credits-display__progress"
                />
                {/* Divider at the monthly-allowance boundary of the combined
                    bar (only when a purchased segment exists). */}
                {meter && meter.dividerFraction < 1 && (
                  <div
                    className="credits-display__progress-divider"
                    data-testid="credits-meter-divider"
                    style={{ left: `${meter.dividerFraction * 100}%` }}
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="credits-display__subtext">
                {meter
                  ? `${meter.creditsRemaining.toLocaleString()} of ${
                      meter.extra.creditsLimit > 0
                        ? // Both totals (D-P5b): the monthly allowance and the
                          // extra purchased credits the bar spans.
                          `${meter.monthly.creditsLimit.toLocaleString()} monthly + ${meter.extra.creditsLimit.toLocaleString()} extra`
                        : meter.monthly.creditsLimit.toLocaleString()
                    } credits left${subscriptionInfo?.expiryDate ? ` (Resets on ${DateUtils.formatDate(new Date(subscriptionInfo.expiryDate), dateFormat)})` : ''}`
                  : 'Loading...'}
              </div>
            </>
          ) : (
            <div className="credits-display__row">
              <span className="credits-display__label">
                Premium Subscriber Credits
                <InfoPopover
                  iconSize={16}
                  content={`Subscribe to get ${AI_CREDITS_MONTHLY} monthly AI credits, covering budget creation (~12 credits), theme generation (~2 credits), and receipt and recipe scans (~2 credits each).`}
                />
              </span>
              <IonButton
                size="small"
                fill="clear"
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
              <span className="credits-display__label">
                Icon Generation Credits
                <InfoPopover
                  iconSize={16}
                  content="Credits used to generate custom icons for your budgets. Each icon costs 1 credit (Fast), 2 (Standard), or 3 (High Quality). Purchase as needed. Packs expire 90 days after purchase."
                />
              </span>
              <IonButton
                size="small"
                fill="clear"
                onClick={onPurchaseCreditsClick}
              >
                Buy
              </IonButton>
            </div>
          ) : (
            <>
              <div className="credits-display__header">
                <span className="credits-display__label">
                  Icon Generation Credits
                  <InfoPopover
                    iconSize={16}
                    content="Credits used to generate custom icons for your budgets. Each icon costs 1 credit (Fast), 2 (Standard), or 3 (High Quality). Purchase as needed. Packs expire 90 days after purchase."
                  />
                </span>
                <IonButton
                  size="small"
                  fill="clear"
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
                  : `${totalUsed.toLocaleString()} of ${totalPurchased.toLocaleString()} used · ${Math.round(percentUsed)}%`}
                {isExpiringSoon &&
                  daysUntilExpiration !== null &&
                  ` · Exp ${daysUntilExpiration}d`}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
