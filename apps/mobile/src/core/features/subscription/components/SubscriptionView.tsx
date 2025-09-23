import React, { useState, useEffect } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonIcon,
  IonBadge,
  IonLoading,
  IonText,
} from '@ionic/react';
import {
  checkmarkCircleOutline,
  barChartOutline,
  timeOutline,
  sparkles,
  card,
  pricetag,
  camera,
  wallet,
} from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { User } from '@/features/budget-tracker/types';
import { stripeService } from '@/features/subscription/services/StripeService';
import { subscriptionService } from '@/features/subscription/services/SubscriptionService';
import { useObservable } from '@/hooks/useObservable';
import './SubscriptionView.scss';

interface SubscriptionViewProps {
  onClose?: () => void;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = ({
  onClose,
}) => {
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subscriptionStatus = useObservable(
    subscriptionService.getSubscriptionStatus(),
  );
  const subscriptionLoading = useObservable(subscriptionService.isLoading());

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Use subscription service as the single source of truth for premium status
  // The subscription service checks the actual Stripe subscription status in Firestore
  const isPremium = subscriptionStatus?.tier === 'premium';

  const premiumFeatures = [
    {
      icon: 'bot',
      title: 'AI Assistant',
      description: 'Get personalized budget insights and recommendations',
    },
    {
      icon: timeOutline,
      title: 'Transaction History',
      description: 'View and analyze all your past transactions',
    },
    {
      icon: barChartOutline,
      title: 'Advanced Charts',
      description: 'Visualize your spending with detailed analytics',
    },
    {
      icon: camera,
      title: 'Receipt Scanning',
      description: 'Scan and track receipts automatically',
    },
    {
      icon: pricetag,
      title: 'Price Intelligence',
      description: 'Get smart shopping recommendations',
    },
    {
      icon: wallet,
      title: 'Unlimited Budgets',
      description: 'Create as many budgets as you need',
    },
  ];

  const handleUpgrade = async () => {
    setCheckoutLoading(true);
    setError(null);

    try {
      const priceId = import.meta.env.VITE_STRIPE_PRICE_ID;
      if (!priceId) {
        throw new Error('Stripe price ID not configured');
      }

      await stripeService.redirectToCheckout(priceId);
    } catch (err) {
      console.error('Upgrade failed:', err);
      setError(err instanceof Error ? err.message : 'Failed to start upgrade');
      setCheckoutLoading(false);
    }
  };

  const handleManageSubscription = async () => {
    setPortalLoading(true);
    setError(null);

    try {
      await stripeService.redirectToPortal();
    } catch (err) {
      console.error('Failed to open customer portal:', err);
      setError(
        err instanceof Error ? err.message : 'Failed to open customer portal',
      );
      setPortalLoading(false);
    }
  };

  const handleBack = () => {
    if (onClose) {
      onClose();
    }
  };

  return (
    <div className="subscription-view">
      <div className="subscription-content">
        {isPremium ? (
          <IonCard className="premium-status">
            <IonCardHeader>
              <IonCardTitle>
                <IonIcon icon={checkmarkCircleOutline} color="success" />
                Premium Member
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p>Thank you for being a premium member!</p>
              <p>You have access to all premium features.</p>
              {user?.subscription?.expiresAt && (
                <p className="expiry">
                  Renews on:{' '}
                  {new Date(
                    user.subscription.expiresAt.toDate(),
                  ).toLocaleDateString()}
                </p>
              )}
              <IonButton
                expand="block"
                fill="outline"
                color="success"
                onClick={handleManageSubscription}
                className="ion-margin-top"
                disabled={portalLoading}
              >
                <IonIcon icon={card} slot="start" />
                Manage Subscription
              </IonButton>
              {onClose && (
                <IonButton
                  expand="block"
                  fill="clear"
                  onClick={handleBack}
                  className="ion-margin-top"
                >
                  Back to Budgets
                </IonButton>
              )}
              {error && (
                <IonText color="danger">
                  <p style={{ marginTop: '10px', fontSize: '14px' }}>{error}</p>
                </IonText>
              )}
            </IonCardContent>
          </IonCard>
        ) : (
          <>
            <IonCard className="upgrade-card">
              <IonCardHeader>
                <IonCardTitle>
                  <IonIcon icon={sparkles} style={{ marginRight: '8px' }} />
                  Upgrade to Premium
                </IonCardTitle>
              </IonCardHeader>
              <IonCardContent>
                <p
                  className="price"
                  style={{ color: 'var(--ion-color-success)' }}
                >
                  <strong>$9.99</strong> / month
                </p>
                <p>
                  Unlock all premium features and take control of your budget
                  with AI-powered insights.
                </p>
                <IonButton
                  expand="block"
                  color="success"
                  onClick={handleUpgrade}
                  className="ion-margin-top"
                  disabled={checkoutLoading}
                >
                  <IonIcon icon={sparkles} slot="start" />
                  Upgrade Now
                </IonButton>
                {onClose && (
                  <IonButton
                    expand="block"
                    fill="outline"
                    onClick={handleBack}
                    className="ion-margin-top"
                  >
                    Back to Budgets
                  </IonButton>
                )}
                {error && (
                  <IonText color="danger">
                    <p style={{ marginTop: '10px', fontSize: '14px' }}>
                      {error}
                    </p>
                  </IonText>
                )}
              </IonCardContent>
            </IonCard>

            <div className="features-section">
              <h3>Premium Features</h3>
              <IonList>
                {premiumFeatures.map((feature, index) => (
                  <IonItem key={index} lines="none">
                    {feature.icon === 'bot' ? (
                      <Bot
                        size={24}
                        style={{
                          marginRight: '16px',
                          color: 'var(--ion-color-success)',
                        }}
                      />
                    ) : (
                      <IonIcon
                        icon={feature.icon}
                        slot="start"
                        color="success"
                      />
                    )}
                    <IonLabel>
                      <h2>{feature.title}</h2>
                      <p>{feature.description}</p>
                    </IonLabel>
                    <IonBadge color="success" slot="end">
                      Premium
                    </IonBadge>
                  </IonItem>
                ))}
              </IonList>
            </div>
          </>
        )}
      </div>

      <IonLoading
        isOpen={checkoutLoading || portalLoading || subscriptionLoading}
        message={
          checkoutLoading
            ? 'Redirecting to checkout...'
            : portalLoading
              ? 'Opening customer portal...'
              : 'Loading subscription...'
        }
      />
    </div>
  );
};
