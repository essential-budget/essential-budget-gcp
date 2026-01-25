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
import { sparkles, alertCircle, checkmarkCircle } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { paymentService, type CheckoutEvent } from '@/core/services/payment';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useCreditBalance } from './CreditBalanceContext';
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

  const [tiers, setTiers] = useState<CreditPriceTier[]>([]);
  const [selectedPriceId, setSelectedPriceId] = useState<string>('');
  const [isLoadingTiers, setIsLoadingTiers] = useState(true);
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [purchaseComplete, setPurchaseComplete] = useState(false);

  /**
   * Load price tiers from API
   */
  const loadTiers = useCallback(async () => {
    setIsLoadingTiers(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/credits/prices');

      if (!response.ok) {
        throw new Error('Failed to load pricing');
      }

      const data = await response.json();
      setTiers(data.tiers);

      // Default to first tier
      if (data.tiers.length > 0 && !selectedPriceId) {
        setSelectedPriceId(data.tiers[0].priceId);
      }
    } catch (err) {
      console.error('Failed to load credit tiers:', err);
      setError('Failed to load pricing. Please try again.');
    } finally {
      setIsLoadingTiers(false);
    }
  }, [selectedPriceId]);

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
  const handleCheckoutEvent = useCallback(async (event: CheckoutEvent) => {
    switch (event.type) {
      case 'completed': {
        // Payment successful - wait for processing (webhook or reconciliation)
        console.log('[Payment] Checkout completed:', event.transactionId);

        if (!event.transactionId) {
          // Should never happen, but handle gracefully
          setPurchaseComplete(true);
          setIsPurchasing(false);
          await refresh();
          break;
        }

        try {
          // Wait for purchase to be processed (polls DB, then fetches from Paddle API)
          const result = await paymentService.waitForPurchaseCompletion(event.transactionId);

          if (result.found) {
            console.log('[Payment] Purchase confirmed:', result);
            setPurchaseComplete(true);
            await refresh(); // Refresh balance
          } else {
            // Rare edge case - show support message
            console.warn('[Payment] Purchase not found after reconciliation:', result);
            setError('Purchase processing. Credits will appear within 1 hour.');
          }
        } catch (err) {
          console.error('[Payment] Error waiting for purchase:', err);
          // Still show success since checkout completed - credits will arrive eventually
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
        setError('Payment failed. Please try again or use a different payment method.');
        setIsPurchasing(false);
        break;
    }
  }, [refresh]);

  /**
   * Handle purchase button click
   */
  const handlePurchase = async () => {
    if (!selectedPriceId || !user) return;

    // Validate frontend before calling API
    const selectedTier = tiers.find((t) => t.priceId === selectedPriceId);
    if (!selectedTier) {
      setError('Please select a credit pack');
      return;
    }

    setIsPurchasing(true);
    setError(null);

    try {
      // Check if user can purchase (backend validation)
      const canPurchaseRes = await fetchWithAuth(
        `/api/credits/can-purchase/${selectedTier.credits}`
      );

      if (!canPurchaseRes.ok) {
        throw new Error('Failed to verify purchase eligibility');
      }

      const canPurchase = await canPurchaseRes.json();

      if (!canPurchase.allowed) {
        setError(canPurchase.reason);
        setIsPurchasing(false);
        return;
      }

      // Open checkout via payment service abstraction
      await paymentService.initialize();
      paymentService.openCheckout(
        selectedPriceId,
        user.email || '',
        user.uid,
        handleCheckoutEvent
      );

      // Note: isPurchasing stays true until we receive completed or closed event
    } catch (err) {
      console.error('Purchase failed:', err);
      setError('Failed to start checkout. Please try again.');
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
    // Check if balance has updated yet
    const purchasedTier = tiers.find(t => t.priceId === selectedPriceId);
    const expectedCredits = purchasedTier?.credits ?? 0;

    return (
      <StandardModalLayout
        isOpen={isOpen}
        title="Purchase Complete"
        onClose={handleClose}
      >
        <div className="purchase-complete">
          <IonIcon icon={checkmarkCircle} color="success" className="success-icon" />
          <IonText>
            <h2>Thank you for your purchase!</h2>
            <p>Your {expectedCredits} credits have been added to your account.</p>
          </IonText>
          {balance && (
            <div className="updated-balance">
              <IonIcon icon={sparkles} color="primary" />
              <span>New balance: <strong>{balance.total.toLocaleString()} credits</strong></span>
            </div>
          )}
        </div>
      </StandardModalLayout>
    );
  }

  const purchaseButton = (
    <IonButton
      expand="block"
      onClick={handlePurchase}
      disabled={!selectedPriceId || isPurchasing || isLoadingTiers}
      className="purchase-button"
    >
      {isPurchasing ? 'Processing...' : 'Purchase'}
    </IonButton>
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      title="Purchase Credits"
      onClose={handleClose}
      hideSave
      footer={purchaseButton}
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
            <IonIcon icon={sparkles} />
            <span>Current balance: <strong>{balance.total.toLocaleString()} credits</strong></span>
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
                  className={`tier-item ${selectedPriceId === tier.priceId ? 'selected' : ''}`}
                >
                  <IonRadio slot="start" value={tier.priceId} />
                  <IonLabel>
                    <h2>{tier.credits.toLocaleString()} Credits</h2>
                    <p>{tier.priceFmt}</p>
                  </IonLabel>
                  {tier.credits >= 500 && (
                    <IonNote slot="end" color="success">
                      Best Value
                    </IonNote>
                  )}
                </IonItem>
              ))}
            </IonList>
          </IonRadioGroup>
        )}

        {/* Error message */}
        {error && (
          <div className="error-message">
            <IonIcon icon={alertCircle} color="danger" />
            <IonText color="danger">{error}</IonText>
          </div>
        )}

        {/* Info footer */}
        <div className="credits-info">
          <p>1 credit = 1 icon generation</p>
          <p>Credits expire 90 days after purchase</p>
        </div>
      </div>
    </StandardModalLayout>
  );
}
