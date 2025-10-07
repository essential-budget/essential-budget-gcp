import React, { useMemo, useEffect, useState } from 'react';
import {
  IonPage,
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
  IonBadge,
} from '@ionic/react';
import {
  time,
  barChart,
  chevronForward,
  sparklesOutline,
  lockClosedOutline,
} from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { featureGates } from '@/utils/featureGates';
import { User } from '@my-eb-app/shared/types/budget-tracker';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { FEATURE_IDS } from '@my-eb-app/shared';
import './MorePage.scss';

const MorePage: React.FC = () => {
  const history = useHistory();
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState(subscriptionService.getCurrentStatus());

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to subscription status changes
  useEffect(() => {
    const subscription = subscriptionService.getSubscriptionStatus().subscribe(setSubscriptionStatus);
    return () => subscription.unsubscribe();
  }, []);

  // Update feature gates with current user
  useMemo(() => {
    featureGates.setUser(user);
  }, [user]);

  // Recalculate menu items when subscription status changes
  const menuItems = useMemo(() => [
    {
      icon: sparklesOutline,
      label: featureGates.getFeatureLabel(FEATURE_IDS.AI_AUTOMATION),
      description: 'Get personalized budget insights',
      route: ROUTES.AI_CHAT,
      isPremium: true,
      hasAccess: featureGates.hasAccess(FEATURE_IDS.AI_AUTOMATION),
    },
    {
      icon: time,
      label: featureGates.getFeatureLabel(FEATURE_IDS.TRANSACTION_HISTORY),
      description: 'View transaction history',
      route: ROUTES.BUDGET_TRACKER_HISTORY,
      isPremium: true,
      hasAccess: featureGates.hasAccess(FEATURE_IDS.TRANSACTION_HISTORY),
    },
    {
      icon: barChart,
      label: featureGates.getFeatureLabel(FEATURE_IDS.CHARTS),
      description: 'View budget analytics',
      route: ROUTES.BUDGET_TRACKER_CHARTS,
      isPremium: true,
      hasAccess: featureGates.hasAccess(FEATURE_IDS.CHARTS),
    },
  ], [subscriptionStatus]);

  const handleItemClick = (item: (typeof menuItems)[0]) => {
    if (item.hasAccess) {
      history.push(item.route);
    }
    // If no access, do nothing - user sees locked state
  };

  return (
    <IonPage>
      <AppHeader />
      <IonContent>
        <IonList>
          {menuItems.map((item) => (
            <IonItem
              key={item.route}
              button
              detail={false}
              onClick={() => handleItemClick(item)}
              className={!item.hasAccess ? 'feature-locked' : ''}
            >
              <IonIcon
                icon={item.icon}
                slot="start"
                color={!item.hasAccess ? 'medium' : undefined}
              />
              <IonLabel className={!item.hasAccess ? 'ion-text-nowrap' : ''}>
                <h2>{item.label}</h2>
                <p>{item.description}</p>
              </IonLabel>
              {!item.hasAccess ? (
                <IonIcon icon={lockClosedOutline} slot="end" color="medium" />
              ) : (
                <IonIcon icon={chevronForward} slot="end" />
              )}
            </IonItem>
          ))}
        </IonList>
      </IonContent>
    </IonPage>
  );
};

export default MorePage;
