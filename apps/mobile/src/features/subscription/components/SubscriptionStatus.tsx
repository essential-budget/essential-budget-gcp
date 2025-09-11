/**
 * Subscription Status Component
 * Displays current subscription status and tier
 */

import React from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonBadge,
  IonItem,
  IonLabel,
  IonNote,
  IonSkeletonText,
} from '@ionic/react';
import { subscriptionService } from '../services/SubscriptionService';
import { useObservable } from '@/hooks/useObservable';

export const SubscriptionStatus: React.FC = () => {
  const status = useObservable(subscriptionService.getSubscriptionStatus());
  const loading = useObservable(subscriptionService.isLoading());

  if (loading) {
    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <IonSkeletonText animated style={{ width: '60%' }} />
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonSkeletonText animated style={{ width: '80%' }} />
          <IonSkeletonText animated style={{ width: '40%' }} />
        </IonCardContent>
      </IonCard>
    );
  }

  if (!status) {
    return null;
  }

  const isPremium = status.tier === 'premium';
  const isTrialing = status.status === 'trialing';
  const isPastDue = status.status === 'past_due';
  const willCancel = status.cancelAtPeriodEnd;

  return (
    <IonCard>
      <IonCardHeader>
        <IonCardTitle>Your Subscription</IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <IonItem lines="none">
          <IonLabel>
            <h2>Current Plan</h2>
            <p>
              <IonBadge color={isPremium ? 'success' : 'medium'}>
                {isPremium ? 'Premium' : 'Free'}
              </IonBadge>
              {isTrialing && (
                <IonBadge color="tertiary" style={{ marginLeft: '8px' }}>
                  Trial
                </IonBadge>
              )}
              {isPastDue && (
                <IonBadge color="warning" style={{ marginLeft: '8px' }}>
                  Payment Required
                </IonBadge>
              )}
              {willCancel && (
                <IonBadge color="danger" style={{ marginLeft: '8px' }}>
                  Canceling
                </IonBadge>
              )}
            </p>
          </IonLabel>
        </IonItem>

        {isPremium && status.billing?.nextBillingDate && !willCancel && (
          <IonItem lines="none">
            <IonLabel>
              <p>Next billing date</p>
              <IonNote>
                {new Date(status.billing.nextBillingDate).toLocaleDateString()}
              </IonNote>
            </IonLabel>
          </IonItem>
        )}

        {willCancel && status.currentPeriodEnd && (
          <IonItem lines="none">
            <IonLabel>
              <p>Access until</p>
              <IonNote color="danger">
                {new Date(status.currentPeriodEnd).toLocaleDateString()}
              </IonNote>
            </IonLabel>
          </IonItem>
        )}

        {isPastDue && (
          <IonItem lines="none">
            <IonLabel color="warning">
              <p>Please update your payment method to continue using premium features.</p>
            </IonLabel>
          </IonItem>
        )}
      </IonCardContent>
    </IonCard>
  );
};