import React, { useState, useCallback, useEffect } from 'react';
import {
  IonButton,
  IonIcon,
  IonSpinner,
  IonText,
  isPlatform,
} from '@ionic/react';
import {
  checkmarkCircle,
  rocketOutline,
  chevronDownOutline,
  chevronUpOutline,
  lockClosedOutline,
  giftOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { paymentService, type CheckoutEvent } from '@/core/services/payment';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useTheme } from '@/core/contexts/ThemeContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import { subscriptionService } from '../services/SubscriptionService';
import { PREMIUM_FEATURES, CREDIT_CONSTANTS } from '@my-eb-app/shared';
import './SubscribeToPremiumModal.scss';

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Get platform-aware cancellation text
 */
function getCancellationText(): string {
  if (isPlatform('ios')) {
    return 'Cancel anytime from the App Store';
  }
  if (isPlatform('android')) {
    return 'Cancel anytime from Google Play';
  }
  return 'Cancel anytime from the billing page';
}

// ============================================================================
// TYPES
// ============================================================================

interface SubscribeToPremiumModalProps {
  isOpen: boolean;
  onClose: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

export function SubscribeToPremiumModal({
  isOpen,
  onClose,
}: SubscribeToPremiumModalProps) {
  const { user } = useAuth();
  const { present: presentToast } = useAppToast();
  const { isDark, palette } = useTheme();
  const { navigate } = useNavigation();
  const primaryColor = palette.pal[0];

  const [isPurchasing, setIsPurchasing] = useState(false);
  const [purchaseComplete, setPurchaseComplete] = useState(false);
  const [expandedFeatures, setExpandedFeatures] = useState<Set<string>>(new Set());
  const [isFirstTimeSubscriber, setIsFirstTimeSubscriber] = useState<boolean | null>(null);

  // Check if user is a first-time subscriber when modal opens
  useEffect(() => {
    if (!isOpen || !user) {
      return;
    }

    const checkSubscriptionStatus = async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch('/api/subscription/status', {
          headers: { 'Authorization': `Bearer ${token}` },
        });
        if (response.ok) {
          const status = await response.json();
          const isFirstTime = !status.receivedSignupCredits;
          console.log('[Subscription] Status check:', { receivedSignupCredits: status.receivedSignupCredits, isFirstTime });
          setIsFirstTimeSubscriber(isFirstTime);
        } else {
          console.warn('[Subscription] Status check failed:', response.status);
          // Default to showing bonus if we can't determine (most users are first-timers)
          setIsFirstTimeSubscriber(true);
        }
      } catch (err) {
        console.error('[Subscription] Failed to check subscription status:', err);
        // Default to showing bonus if we can't determine
        setIsFirstTimeSubscriber(true);
      }
    };

    checkSubscriptionStatus();
  }, [isOpen, user]);

  const toggleFeature = (featureId: string) => {
    setExpandedFeatures(prev => {
      const next = new Set(prev);
      if (next.has(featureId)) {
        next.delete(featureId);
      } else {
        next.add(featureId);
      }
      return next;
    });
  };

  /**
   * Handle checkout events from payment service abstraction
   */
  const handleCheckoutEvent = useCallback(async (event: CheckoutEvent) => {
    switch (event.type) {
      case 'completed': {
        console.log('[Subscription] Checkout completed:', event.transactionId);

        if (!event.transactionId) {
          paymentService.closeCheckout();
          setPurchaseComplete(true);
          setIsPurchasing(false);
          subscriptionService.refreshSubscriptionStatus();
          break;
        }

        try {
          const result = await paymentService.waitForSubscriptionCompletion(event.transactionId);
          paymentService.closeCheckout();

          if (result.success) {
            console.log('[Subscription] Subscription confirmed:', result);
            setPurchaseComplete(true);
            subscriptionService.refreshSubscriptionStatus();
          } else {
            console.warn('[Subscription] Subscription not confirmed:', result);
            presentToast({
              message: result.error || 'Subscription activation delayed. Please refresh the page.',
              color: 'warning',
            });
            // Still show success since payment went through
            setPurchaseComplete(true);
          }
        } catch (err) {
          console.error('[Subscription] Error waiting for subscription:', err);
          paymentService.closeCheckout();
          // Payment completed, subscription will activate
          setPurchaseComplete(true);
        }

        setIsPurchasing(false);
        break;
      }

      case 'closed':
        console.log('[Subscription] Checkout closed');
        setIsPurchasing(false);
        break;

      case 'error':
        console.error('[Subscription] Checkout error:', event.error);
        presentToast({
          message: 'Payment failed. Please try again or use a different payment method.',
          color: 'danger',
        });
        setIsPurchasing(false);
        break;
    }
  }, [presentToast]);

  /**
   * Handle subscribe button click
   */
  const handleSubscribe = async () => {
    const priceId = import.meta.env.VITE_PADDLE_PREMIUM_PRICE_ID;
    if (!priceId) {
      presentToast({
        message: 'Subscription is not configured. Please try again later.',
        color: 'danger',
      });
      return;
    }

    if (!user || !user.email) {
      presentToast({ message: 'Please sign in to subscribe.', color: 'danger' });
      return;
    }

    setIsPurchasing(true);

    try {
      await paymentService.initialize();
      paymentService.openCheckout(
        priceId,
        user.email,
        user.uid,
        handleCheckoutEvent,
        { theme: isDark ? 'dark' : 'light' }
      );
    } catch (err) {
      console.error('Subscribe failed:', err);
      presentToast({
        message: 'Failed to start checkout. Please try again.',
        color: 'danger',
      });
      setIsPurchasing(false);
    }
  };

  /**
   * Handle modal close
   */
  const handleClose = () => {
    if (!isPurchasing) {
      // Reset state when closing
      setPurchaseComplete(false);
      setIsFirstTimeSubscriber(null);
      onClose();
    }
  };

  /**
   * Handle "Start Exploring" button click
   * New subscribers → Icon Sets (to use their credits)
   * Returning subscribers → Home
   */
  const handleStartExploring = () => {
    handleClose();
    if (isFirstTimeSubscriber) {
      navigate(ROUTES.ICON_SETS);
    } else {
      navigate(ROUTES.HOME);
    }
  };

  // Render success state
  if (purchaseComplete) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        title="Welcome to Premium!"
        onClose={handleClose}
        hideSave
      >
        <div className="subscribe-success">
          <div className="subscribe-success__celebration">
            <IonIcon icon={checkmarkCircle} color="success" className="subscribe-success__icon" />
            <IonText>
              <h2>You're now a Premium member!</h2>
              <p className="subscribe-success__subtitle">
                Thank you for supporting Essential Budget
              </p>
            </IonText>
          </div>

          {isFirstTimeSubscriber && (
            <div
              className="subscribe-success__bonus"
              style={{ borderColor: primaryColor }}
            >
              <IonIcon icon={giftOutline} style={{ color: primaryColor }} />
              <span>
                As a new subscriber, <strong style={{ color: primaryColor }}>{CREDIT_CONSTANTS.PREMIUM_SIGNUP_BONUS} icon credits</strong> have been added to your account!
              </span>
            </div>
          )}

          <div className="subscribe-success__benefits">
            <h3>Your Premium Benefits</h3>
            <ul>
              {PREMIUM_FEATURES.slice(0, 4).map((feature) => (
                <li key={feature.id}>
                  <IonIcon icon={checkmarkCircle} color="success" />
                  <span>{feature.name}</span>
                </li>
              ))}
              <li>
                <IonIcon icon={checkmarkCircle} color="success" />
                <span>And more...</span>
              </li>
            </ul>
          </div>

          <div className="subscribe-success__cta">
            <h3>Get Started</h3>
            <p>
              {isFirstTimeSubscriber
                ? 'Use your complimentary icon credits to generate custom icons for your budget categories.'
                : 'Try AI-powered budget creation or share your budget with family members.'}
            </p>
            <IonButton
              onClick={handleStartExploring}
              className="subscribe-success__button"
              style={{ '--background': primaryColor } as React.CSSProperties}
            >
              <IonIcon icon={rocketOutline} slot="start" />
              {isFirstTimeSubscriber ? 'Generate Icons' : 'Start Exploring'}
            </IonButton>
          </div>
        </div>
      </StandardModalLayout>
    );
  }

  // Render purchase form
  return (
    <StandardModalLayout
      isOpen={isOpen}
      title="Upgrade to Premium"
      onClose={handleClose}
      hideSave
    >
      <div className="subscribe-modal">
        {/* Pricing header */}
        <div className="subscribe-modal__header">
          <div className="subscribe-modal__price">
            <span className="subscribe-modal__price-amount" style={{ color: primaryColor }}>$11.99</span>
            <span className="subscribe-modal__price-period">/ month + tax</span>
          </div>
          <p className="subscribe-modal__tagline">
            Unlock the full power of Essential Budget
          </p>
        </div>

        {/* First-time subscriber bonus */}
        {isFirstTimeSubscriber && (
          <div
            className="subscribe-modal__bonus"
            style={{ borderColor: primaryColor }}
          >
            <span>
              As a new subscriber, you'll receive <strong style={{ color: primaryColor }}>{CREDIT_CONSTANTS.PREMIUM_SIGNUP_BONUS} complimentary icon credits</strong> to generate custom category icons!
            </span>
          </div>
        )}

        {/* Benefits list */}
        <div className="subscribe-modal__benefits">
          <h3>Premium Benefits</h3>
          {PREMIUM_FEATURES.map((feature) => {
            const isExpanded = expandedFeatures.has(feature.id);
            return (
              <div
                key={feature.id}
                className={`subscribe-modal__benefit ${isExpanded ? 'subscribe-modal__benefit--expanded' : ''}`}
              >
                <button
                  className="subscribe-modal__benefit-header"
                  onClick={() => toggleFeature(feature.id)}
                  type="button"
                >
                  <span>{feature.name}</span>
                  <IonIcon
                    icon={isExpanded ? chevronUpOutline : chevronDownOutline}
                    style={{ color: primaryColor }}
                  />
                </button>
                {isExpanded && (
                  <p className="subscribe-modal__benefit-description">
                    {feature.description}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Subscribe button or processing state */}
        {isPurchasing ? (
          <div className="subscribe-modal__processing">
            <IonSpinner />
            <IonText color="medium">Processing your subscription...</IonText>
          </div>
        ) : (
          <div className="subscribe-modal__action">
            <IonButton
              onClick={handleSubscribe}
              className="subscribe-modal__button"
              style={{ '--background': primaryColor } as React.CSSProperties}
            >
              Subscribe Now
            </IonButton>
            <div className="subscribe-modal__secure">
              <IonIcon icon={lockClosedOutline} />
              <span>Secure payment by Paddle</span>
            </div>
            <div className="subscribe-modal__info">
              <p>{getCancellationText()}.</p>
              <p>Subscription renews monthly.</p>
            </div>
          </div>
        )}
      </div>
    </StandardModalLayout>
  );
}
