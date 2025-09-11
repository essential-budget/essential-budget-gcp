import React, { useState, useEffect } from 'react';
import {
  IonPage,
  IonContent,
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonIcon,
  IonButtons,
  IonBackButton,
  IonBadge,
  IonToolbar,
} from '@ionic/react';
import { checkmarkCircleOutline, barChartOutline, timeOutline } from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { User } from '@/features/budget-tracker/types';
import './SubscriptionPage.scss';

const SubscriptionPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);
  
  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);
  const isPremium = user?.subscription?.status === 'premium';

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
  ];

  const handleUpgrade = () => {
    // This will be implemented in Phase 7 with Stripe integration
    console.log('Upgrade to premium - coming soon!');
  };

  const handleManageSubscription = () => {
    // This will open Stripe customer portal in Phase 7
    console.log('Manage subscription - coming soon!');
  };

  return (
    <IonPage className="subscription-page">
      <AppHeader 
        additionalToolbar={
          <IonToolbar>
            <IonButtons slot="start">
              <IonBackButton defaultHref="/tracker/budgets" />
            </IonButtons>
            <div className="ion-text-center ion-padding-vertical">
              <h3>Subscription</h3>
            </div>
          </IonToolbar>
        }
      />

      <IonContent>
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
                    Renews on: {new Date(user.subscription.expiresAt.toDate()).toLocaleDateString()}
                  </p>
                )}
                <IonButton 
                  expand="block" 
                  fill="outline" 
                  color="success"
                  onClick={handleManageSubscription}
                  className="ion-margin-top"
                >
                  Manage Subscription
                </IonButton>
              </IonCardContent>
            </IonCard>
          ) : (
            <>
              <IonCard className="upgrade-card">
                <IonCardHeader>
                  <IonCardTitle>Upgrade to Premium</IonCardTitle>
                </IonCardHeader>
                <IonCardContent>
                  <p className="price" style={{ color: 'var(--ion-color-success)' }}>
                    <strong>$4.99</strong> / month
                  </p>
                  <p>Unlock all premium features and take control of your budget with AI-powered insights.</p>
                  <IonButton 
                    expand="block" 
                    color="success"
                    onClick={handleUpgrade}
                    className="ion-margin-top"
                  >
                    Upgrade Now
                  </IonButton>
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
                          style={{ marginRight: '16px', color: 'var(--ion-color-success)' }}
                        />
                      ) : (
                        <IonIcon icon={feature.icon} slot="start" color="success" />
                      )}
                      <IonLabel>
                        <h2>{feature.title}</h2>
                        <p>{feature.description}</p>
                      </IonLabel>
                      <IonBadge color="success" slot="end">Premium</IonBadge>
                    </IonItem>
                  ))}
                </IonList>
              </div>
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default SubscriptionPage;