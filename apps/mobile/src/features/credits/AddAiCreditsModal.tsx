import React, { useState, useEffect, useCallback } from 'react';
import { IonSpinner, IonText, IonIcon, IonButton } from '@ionic/react';
import {
  alertCircle,
  checkmarkCircle,
  flashOutline,
  lockClosedOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { paymentService, type CheckoutEvent } from '@/core/services/payment';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useTheme } from '@/core/contexts/ThemeContext';
import {
  ADD_AI_CREDITS_LABEL,
  AI_CREDITS_PACK_CREDITS,
} from '@my-eb-app/shared';
import './AddAiCreditsModal.scss';

// ============================================================================
// TYPES
// ============================================================================

interface AddAiCreditsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Optional context line (e.g. "You're out of AI credits for scanning.") */
  message?: string;
}

interface AiPackPrice {
  priceId: string;
  credits: number;
  priceFmt: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * The "Add 500 AI Credits" purchase surface (v2 pricing D8): a single $6.99
 * one-time Paddle purchase granting 500 AI credits as a persistent rollover
 * balance. Monthly credits spend first; the purchased balance never expires
 * and packs accumulate. Mirrors PurchaseCreditsModal's checkout flow but
 * refreshes the AI quota (the combined credits meter) instead of the icon
 * credit balance.
 */
export function AddAiCreditsModal({
  isOpen,
  onClose,
  message,
}: AddAiCreditsModalProps) {
  const { user, refreshAiQuota } = useAuth();
  const { presentWarning, presentApiError } = useAppToast();
  const { isDark, palette } = useTheme();
  const primaryColor = palette.pal[0];

  const [pack, setPack] = useState<AiPackPrice | null>(null);
  const [isLoadingPack, setIsLoadingPack] = useState(true);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [purchaseComplete, setPurchaseComplete] = useState(false);

  /** Load the pack's Paddle price id from the shared prices endpoint. */
  const loadPack = useCallback(async () => {
    setIsLoadingPack(true);
    try {
      const response = await fetchWithAuth('/api/credits/prices');
      if (!response.ok) {
        throw new Error('Failed to load pricing');
      }
      const data = await response.json();
      setPack(data.aiPack ?? null);
    } catch (err) {
      console.error('Failed to load AI credit pack pricing:', err);
      presentApiError(err, 'load pricing');
    } finally {
      setIsLoadingPack(false);
    }
  }, [presentApiError]);

  useEffect(() => {
    if (isOpen) {
      loadPack();
      setPurchaseComplete(false);
    }
  }, [isOpen, loadPack]);

  /** Checkout events from the payment service abstraction. */
  const handleCheckoutEvent = useCallback(
    async (event: CheckoutEvent) => {
      switch (event.type) {
        case 'completed': {
          console.log(
            '[Payment] AI credits checkout completed:',
            event.transactionId,
          );

          if (!event.transactionId) {
            // Should never happen, but handle gracefully
            paymentService.closeCheckout();
            setPurchaseComplete(true);
            setIsPurchasing(false);
            await refreshAiQuota();
            break;
          }

          try {
            // Wait for processing (webhook, or reconciliation fallback)
            const result = await paymentService.waitForPurchaseCompletion(
              event.transactionId,
            );
            paymentService.closeCheckout();

            if (result.found) {
              setPurchaseComplete(true);
              await refreshAiQuota();
            } else {
              console.warn(
                '[Payment] AI credit purchase not found after reconciliation:',
                result,
              );
              presentWarning(
                'Purchase processing. Credits will appear within 1 hour.',
              );
            }
          } catch (err) {
            console.error('[Payment] Error waiting for purchase:', err);
            // Checkout completed - credits will arrive via webhook/job
            paymentService.closeCheckout();
            setPurchaseComplete(true);
            await refreshAiQuota();
          }

          setIsPurchasing(false);
          break;
        }

        case 'closed':
          // User closed checkout without completing - not an error
          setIsPurchasing(false);
          break;

        case 'error':
          console.error('[Payment] Checkout error:', event.error);
          presentWarning(
            'Payment failed. Please try again or use a different payment method.',
          );
          setIsPurchasing(false);
          break;
      }
    },
    [refreshAiQuota, presentWarning],
  );

  const handlePurchase = async () => {
    if (!pack?.priceId || !user) return;
    setIsPurchasing(true);
    try {
      await paymentService.initialize();
      paymentService.openCheckout(
        pack.priceId,
        user.email || '',
        user.uid,
        handleCheckoutEvent,
        { theme: isDark ? 'dark' : 'light' },
      );
      // isPurchasing stays true until a completed or closed event arrives
    } catch (err) {
      console.error('AI credit purchase failed:', err);
      presentApiError(err, 'start checkout');
      setIsPurchasing(false);
    }
  };

  const handleClose = () => {
    if (!isPurchasing) {
      onClose();
    }
  };

  const credits = pack?.credits ?? AI_CREDITS_PACK_CREDITS;

  if (purchaseComplete) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        title="Purchase Complete"
        onClose={handleClose}
        hideSave
        useReadableFonts
      >
        <div className="add-ai-credits-complete" data-testid="ai-pack-complete">
          <IonIcon
            icon={checkmarkCircle}
            color="success"
            className="add-ai-credits-complete__icon"
          />
          <IonText>
            <h2>Thank you for your purchase!</h2>
            <p>
              {credits.toLocaleString()} AI credits have been added to your
              account. Your monthly credits are used first; the extra credits
              you purchased never expire.
            </p>
          </IonText>
        </div>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      title={ADD_AI_CREDITS_LABEL}
      onClose={handleClose}
      hideSave
      useReadableFonts
    >
      <div className="add-ai-credits-modal" data-testid="ai-pack-modal">
        {message && (
          <div className="add-ai-credits-modal__message">
            <IonIcon icon={alertCircle} color="warning" />
            <IonText color="warning">{message}</IonText>
          </div>
        )}

        {isLoadingPack ? (
          <div className="add-ai-credits-modal__loading">
            <IonSpinner />
            <IonText color="medium">Loading pricing...</IonText>
          </div>
        ) : (
          <>
            <div
              className="add-ai-credits-modal__pack"
              style={{ borderColor: primaryColor }}
              data-testid="ai-pack-offer"
            >
              <IonIcon icon={flashOutline} style={{ color: primaryColor }} />
              <div className="add-ai-credits-modal__pack-text">
                <strong>{credits.toLocaleString()} AI Credits</strong>
                <span>{pack ? `${pack.priceFmt} + tax` : ''} one-time</span>
              </div>
            </div>

            <div className="add-ai-credits-modal__info">
              <p>
                Extra credits are used only after your monthly credits run out,
                and they roll over: whatever you do not use stays available next
                month.
              </p>
            </div>

            {isPurchasing ? (
              <div className="add-ai-credits-modal__processing">
                <IonSpinner />
                <IonText color="medium">Confirming your purchase...</IonText>
              </div>
            ) : (
              <div className="add-ai-credits-modal__purchase">
                <IonButton
                  onClick={handlePurchase}
                  disabled={!pack?.priceId}
                  data-testid="ai-pack-purchase"
                  style={
                    { '--background': primaryColor } as React.CSSProperties
                  }
                >
                  Purchase
                </IonButton>
                <div className="add-ai-credits-modal__secure">
                  <IonIcon icon={lockClosedOutline} />
                  <span>Secure payment by Paddle</span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </StandardModalLayout>
  );
}
