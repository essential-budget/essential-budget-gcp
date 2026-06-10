import React, { useState, useEffect, useCallback } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonRadio,
  IonRadioGroup,
  IonSpinner,
  IonText,
  IonIcon,
  IonNote,
  IonButton,
} from '@ionic/react';
import {
  alertCircle,
  checkmarkCircle,
  colorPaletteOutline,
  lockClosedOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { paymentService, type CheckoutEvent } from '@/core/services/payment';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useCreditBalance } from './CreditBalanceContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import type { CreditPriceTier } from '@my-eb-app/shared';
import './PurchaseCreditsModal.scss';

// ============================================================================
// TYPES
// ============================================================================

interface PurchaseCreditsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Optional message to display (e.g., "You don't have enough credits") */
  message?: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function PurchaseCreditsModal({
  isOpen,
  onClose,
  message,
}: PurchaseCreditsModalProps) {
  const { user } = useAuth();
  const { balance, refresh } = useCreditBalance();
  const { presentWarning, presentApiError } = useAppToast();
  const { isDark, palette } = useTheme();
  const primaryColor = palette.pal[0];
  const { navigate } = useNavigation();

  const [tiers, setTiers] = useState<CreditPriceTier[]>([]);
  const [selectedPriceId, setSelectedPriceId] = useState<string>('');
  const [isLoadingTiers, setIsLoadingTiers] = useState(true);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [purchaseComplete, setPurchaseComplete] = useState(false);

  /**
   * Load price tiers from API
   */
  const loadTiers = useCallback(async () => {
    setIsLoadingTiers(true);

    try {
      const response = await fetchWithAuth('/api/credits/prices');

      if (!response.ok) {
        throw new Error('Failed to load pricing');
      }

      const data = await response.json();
      setTiers(data.tiers);

      // Default to first tier (use functional update to avoid stale closure)
      if (data.tiers.length > 0) {
        setSelectedPriceId((current) => current || data.tiers[0].priceId);
      }
    } catch (err) {
      console.error('Failed to load credit tiers:', err);
      presentApiError(err, 'load pricing');
    } finally {
      setIsLoadingTiers(false);
    }
  }, [presentApiError]);

  // Load tiers when modal opens
  useEffect(() => {
    if (isOpen) {
      loadTiers();
      setPurchaseComplete(false);
    }
  }, [isOpen, loadTiers]);

  /**
   * Handle checkout events from payment service abstraction
   */
  const handleCheckoutEvent = useCallback(
    async (event: CheckoutEvent) => {
      switch (event.type) {
        case 'completed': {
          // Payment successful - wait for processing (webhook or reconciliation)
          // Keep Paddle overlay open showing success while we confirm
          console.log('[Payment] Checkout completed:', event.transactionId);

          if (!event.transactionId) {
            // Should never happen, but handle gracefully
            paymentService.closeCheckout();
            setPurchaseComplete(true);
            setIsPurchasing(false);
            await refresh();
            break;
          }

          try {
            // Wait for purchase to be processed (polls DB, then fetches from Paddle API)
            const result = await paymentService.waitForPurchaseCompletion(
              event.transactionId,
            );

            // Close Paddle overlay now that we've confirmed
            paymentService.closeCheckout();

            if (result.found) {
              console.log('[Payment] Purchase confirmed:', result);
              setPurchaseComplete(true);
              await refresh(); // Refresh balance
            } else {
              // Rare edge case - show support message
              console.warn(
                '[Payment] Purchase not found after reconciliation:',
                result,
              );
              presentWarning(
                'Purchase processing. Credits will appear within 1 hour.',
              );
            }
          } catch (err) {
            console.error('[Payment] Error waiting for purchase:', err);
            // Close overlay and show success since checkout completed - credits will arrive eventually
            paymentService.closeCheckout();
            setPurchaseComplete(true);
            await refresh();
          }

          setIsPurchasing(false);
          break;
        }

        case 'closed':
          // User closed checkout without completing
          console.log('[Payment] Checkout closed');
          setIsPurchasing(false);
          // Don't show error - user intentionally closed
          break;

        case 'error':
          // Payment failed
          console.error('[Payment] Checkout error:', event.error);
          presentWarning(
            'Payment failed. Please try again or use a different payment method.',
          );
          setIsPurchasing(false);
          break;
      }
    },
    [refresh, presentApiError, presentWarning],
  );

  /**
   * Handle purchase button click
   */
  const handlePurchase = async () => {
    if (!selectedPriceId || !user) return;

    // Validate frontend before calling API
    const selectedTier = tiers.find((t) => t.priceId === selectedPriceId);
    if (!selectedTier) {
      presentWarning('Please select a credit pack');
      return;
    }

    setIsPurchasing(true);

    try {
      // Check if user can purchase (backend validation)
      const canPurchaseRes = await fetchWithAuth(
        `/api/credits/can-purchase/${selectedTier.credits}`,
      );

      if (!canPurchaseRes.ok) {
        throw new Error('Failed to verify purchase eligibility');
      }

      const canPurchase = await canPurchaseRes.json();

      if (!canPurchase.allowed) {
        presentApiError(new Error(canPurchase.reason), 'verify purchase');
        setIsPurchasing(false);
        return;
      }

      // Open checkout via payment service abstraction
      await paymentService.initialize();
      paymentService.openCheckout(
        selectedPriceId,
        user.email || '',
        user.uid,
        handleCheckoutEvent,
        { theme: isDark ? 'dark' : 'light' },
      );

      // Note: isPurchasing stays true until we receive completed or closed event
    } catch (err) {
      console.error('Purchase failed:', err);
      presentApiError(err, 'start checkout');
      setIsPurchasing(false);
    }
  };

  /**
   * Handle modal close
   */
  const handleClose = () => {
    if (!isPurchasing) {
      onClose();
    }
  };

  // Render purchase complete state
  if (purchaseComplete) {
    const purchasedTier = tiers.find((t) => t.priceId === selectedPriceId);
    const expectedCredits = purchasedTier?.credits ?? 0;

    return (
      <StandardModalLayout
        isOpen={isOpen}
        title="Purchase Complete"
        onClose={handleClose}
        hideSave
        useReadableFonts
      >
        <div className="purchase-complete">
          <div className="purchase-complete__celebration">
            <IonIcon
              icon={checkmarkCircle}
              color="success"
              className="purchase-complete__icon"
            />
            <IonText>
              <h2>Thank you for your purchase!</h2>
              <p className="purchase-complete__subtitle">
                {expectedCredits.toLocaleString()} icon credits have been added
                to your account
              </p>
            </IonText>
          </div>

          <div
            className="purchase-complete__balance"
            style={{
              border: `2px solid ${primaryColor}`,
              color: primaryColor,
            }}
          >
            <span>
              Your balance:{' '}
              <strong>
                {balance?.total.toLocaleString() ??
                  expectedCredits.toLocaleString()}
              </strong>{' '}
              icon credits
            </span>
          </div>

          <div className="purchase-complete__cta">
            <h3>Ready to Create?</h3>
            <p>
              Use your icon credits to generate unique, AI-powered icons for
              your budget categories. Each icon costs 1 credit (Fast), 2
              (Standard), or 3 (High Quality).
            </p>
            <IonButton
              onClick={() => {
                onClose();
                navigate(ROUTES.ICON_SETS);
              }}
              className="purchase-complete__button"
              style={{ '--background': primaryColor } as React.CSSProperties}
            >
              <IonIcon icon={colorPaletteOutline} slot="start" />
              Start Generating Icons
            </IonButton>
          </div>

          <div className="purchase-complete__info">
            <p>Icon credits expire 90 days after purchase</p>
          </div>
        </div>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      title="Purchase Icon Credits"
      onClose={handleClose}
      hideSave
      useReadableFonts
    >
      <div className="purchase-credits-modal">
        {/* Message (e.g., "You don't have enough credits") */}
        {message && (
          <div className="credits-message">
            <IonIcon icon={alertCircle} color="warning" />
            <IonText color="warning">{message}</IonText>
          </div>
        )}

        {/* Current balance */}
        {balance && (
          <div className="current-balance">
            <span>
              Current balance:{' '}
              <strong style={{ color: primaryColor }}>
                {balance.total.toLocaleString()} icon credits
              </strong>
            </span>
          </div>
        )}

        {/* Loading state */}
        {isLoadingTiers ? (
          <div className="loading-container">
            <IonSpinner />
            <IonText color="medium">Loading pricing...</IonText>
          </div>
        ) : (
          /* Price tiers */
          <IonRadioGroup
            value={selectedPriceId}
            onIonChange={(e) => setSelectedPriceId(e.detail.value)}
          >
            <IonList className="tier-list">
              {tiers.map((tier) => (
                <IonItem
                  key={tier.priceId}
                  disabled={isPurchasing}
                  className={`tier-item ${selectedPriceId === tier.priceId ? 'selected' : ''}`}
                >
                  <IonRadio
                    slot="start"
                    value={tier.priceId}
                    labelPlacement="end"
                  >
                    <IonLabel>
                      <h2>{tier.credits.toLocaleString()} Icon Credits</h2>
                      <p>{tier.priceFmt} + tax</p>
                    </IonLabel>
                  </IonRadio>
                  {tier.discount > 0 && (
                    <IonNote slot="end" color="success">
                      Save {tier.discount}%
                    </IonNote>
                  )}
                </IonItem>
              ))}
            </IonList>
          </IonRadioGroup>
        )}

        {/* Purchase button or processing state */}
        {!isLoadingTiers &&
          (isPurchasing ? (
            <div className="processing-container">
              <IonSpinner />
              <IonText color="medium">Confirming your purchase...</IonText>
            </div>
          ) : (
            <div className="purchase-button-container">
              <IonButton
                onClick={handlePurchase}
                disabled={!selectedPriceId}
                className="purchase-button"
                style={{ '--background': primaryColor } as React.CSSProperties}
              >
                Purchase
              </IonButton>
              <div className="secure-checkout">
                <IonIcon icon={lockClosedOutline} />
                <span>Secure payment by Paddle</span>
              </div>
            </div>
          ))}

        {/* Info footer */}
        <div className="credits-info">
          <p>1-3 credits per icon (Fast: 1, Standard: 2, High: 3)</p>
          <p>Icon credits expire 90 days after purchase</p>
        </div>
      </div>
    </StandardModalLayout>
  );
}
