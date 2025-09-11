/**
 * Upgrade Prompt Component
 * Shows upgrade to premium CTA
 */

import React, { useState } from 'react';
import {
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonButton,
  IonLoading,
  IonText,
  IonIcon,
} from '@ionic/react';
import { sparkles } from 'ionicons/icons';
import { stripeService } from '../services/StripeService';

interface UpgradePromptProps {
  title?: string;
  description?: string;
  priceText?: string;
  buttonText?: string;
  compact?: boolean;
}

export const UpgradePrompt: React.FC<UpgradePromptProps> = ({
  title = 'Upgrade to Premium',
  description = 'Unlock all features and get the most out of your budget tracking',
  priceText = '$5.99/month',
  buttonText = 'Upgrade Now',
  compact = false,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUpgrade = async () => {
    setLoading(true);
    setError(null);
    
    try {
      // Get price ID from environment
      const priceId = process.env.REACT_APP_STRIPE_PRICE_ID;
      if (!priceId) {
        throw new Error('Stripe price ID not configured');
      }
      
      // Redirect to Stripe checkout
      await stripeService.redirectToCheckout(priceId);
    } catch (err) {
      console.error('Upgrade failed:', err);
      setError(err instanceof Error ? err.message : 'Failed to start upgrade');
      setLoading(false);
    }
  };

  if (compact) {
    return (
      <>
        <IonButton
          expand="block"
          color="primary"
          onClick={handleUpgrade}
          disabled={loading}
        >
          <IonIcon icon={sparkles} slot="start" />
          {buttonText} - {priceText}
        </IonButton>
        {error && (
          <IonText color="danger">
            <p style={{ textAlign: 'center', fontSize: '14px' }}>{error}</p>
          </IonText>
        )}
        <IonLoading isOpen={loading} message="Starting checkout..." />
      </>
    );
  }

  return (
    <>
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            <IonIcon icon={sparkles} style={{ marginRight: '8px' }} />
            {title}
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <p>{description}</p>
          
          <div style={{ marginTop: '20px', textAlign: 'center' }}>
            <IonText>
              <h2 style={{ margin: '10px 0' }}>{priceText}</h2>
            </IonText>
            
            <IonButton
              expand="block"
              color="primary"
              size="large"
              onClick={handleUpgrade}
              disabled={loading}
            >
              <IonIcon icon={sparkles} slot="start" />
              {buttonText}
            </IonButton>
            
            {error && (
              <IonText color="danger">
                <p style={{ marginTop: '10px', fontSize: '14px' }}>{error}</p>
              </IonText>
            )}
          </div>
        </IonCardContent>
      </IonCard>
      
      <IonLoading isOpen={loading} message="Starting checkout..." />
    </>
  );
};