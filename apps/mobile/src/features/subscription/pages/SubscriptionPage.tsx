/**
 * Subscription Page
 * Main page for managing subscriptions
 */

import React, { useEffect, useState } from 'react';
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonIcon,
  IonRefresher,
  IonRefresherContent,
  IonLoading,
  IonButtons,
  IonBackButton,
  RefresherEventDetail,
} from '@ionic/react';
import { card, refresh } from 'ionicons/icons';
import { useHistory, useLocation } from 'react-router-dom';
import { subscriptionService } from '../services/SubscriptionService';
import { stripeService } from '../services/StripeService';
import { SubscriptionStatus } from '../components/SubscriptionStatus';
import { PremiumFeaturesList } from '../components/PremiumFeaturesList';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { useObservable } from '@/hooks/useObservable';

export const SubscriptionPage: React.FC = () => {
  const history = useHistory();
  const location = useLocation();
  const [portalLoading, setPortalLoading] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  
  const status = useObservable(subscriptionService.getSubscriptionStatus());
  const loading = useObservable(subscriptionService.isLoading());

  useEffect(() => {
    // Check for checkout success/cancel in URL params
    const params = new URLSearchParams(location.search);
    const success = params.get('success');
    const canceled = params.get('canceled');
    const sessionId = params.get('session_id');

    if (success === 'true') {
      // Handle successful checkout
      subscriptionService.handleCheckoutSuccess(sessionId || undefined);
      // Clear URL params
      history.replace('/subscription');
    } else if (canceled === 'true') {
      // Handle canceled checkout
      subscriptionService.handleCheckoutCanceled();
      // Clear URL params
      history.replace('/subscription');
    }
  }, [location, history]);

  const handleRefresh = async (event: CustomEvent<RefresherEventDetail>) => {
    await subscriptionService.refreshSubscriptionStatus();
    event.detail.complete();
  };

  const handleManageSubscription = async () => {
    setPortalLoading(true);
    setPortalError(null);
    
    try {
      await stripeService.redirectToPortal();
    } catch (err) {
      console.error('Failed to open customer portal:', err);
      setPortalError(err instanceof Error ? err.message : 'Failed to open customer portal');
      setPortalLoading(false);
    }
  };

  const isPremium = status?.tier === 'premium';

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/settings" />
          </IonButtons>
          <IonTitle>Subscription</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={() => subscriptionService.refreshSubscriptionStatus()}>
              <IonIcon icon={refresh} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      
      <IonContent>
        <IonRefresher slot="fixed" onIonRefresh={handleRefresh}>
          <IonRefresherContent />
        </IonRefresher>
        
        <div style={{ padding: '16px' }}>
          {/* Current subscription status */}
          <SubscriptionStatus />
          
          {/* Premium features list */}
          <div style={{ marginTop: '20px' }}>
            <h2 style={{ padding: '0 16px' }}>Premium Features</h2>
            <PremiumFeaturesList />
          </div>
          
          {/* Upgrade or manage subscription */}
          <div style={{ marginTop: '20px' }}>
            {!isPremium ? (
              <UpgradePrompt />
            ) : (
              <IonButton
                expand="block"
                fill="outline"
                onClick={handleManageSubscription}
                disabled={portalLoading}
              >
                <IonIcon icon={card} slot="start" />
                Manage Subscription
              </IonButton>
            )}
            
            {portalError && (
              <p style={{ 
                color: 'var(--ion-color-danger)', 
                textAlign: 'center',
                marginTop: '10px',
                fontSize: '14px'
              }}>
                {portalError}
              </p>
            )}
          </div>
        </div>
        
        <IonLoading isOpen={loading || portalLoading} message="Loading..." />
      </IonContent>
    </IonPage>
  );
};