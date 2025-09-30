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
import './MorePage.scss';

const MorePage: React.FC = () => {
  const history = useHistory();
  const { budgetTrackerService } = useApp();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(setUser);
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Update feature gates with current user
  useMemo(() => {
    featureGates.setUser(user);
  }, [user]);

  const menuItems = [
    {
      icon: sparklesOutline,
      label: featureGates.getFeatureLabel('AI_CHAT'),
      description: 'Get personalized budget insights',
      route: ROUTES.AI_CHAT,
      isPremium: true,
      hasAccess: featureGates.hasAccess('AI_CHAT'),
    },
    {
      icon: time,
      label: featureGates.getFeatureLabel('HISTORY'),
      description: 'View transaction history',
      route: ROUTES.BUDGET_TRACKER_HISTORY,
      isPremium: true,
      hasAccess: featureGates.hasAccess('HISTORY'),
    },
    {
      icon: barChart,
      label: featureGates.getFeatureLabel('CHARTS'),
      description: 'View budget analytics',
      route: ROUTES.BUDGET_TRACKER_CHARTS,
      isPremium: true,
      hasAccess: featureGates.hasAccess('CHARTS'),
    },
  ];

  const handleItemClick = (item: (typeof menuItems)[0]) => {
    if (!item.hasAccess) {
      // Show upgrade prompt or navigate to subscription page
      history.push('/account/subscription');
    } else {
      history.push(item.route);
    }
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
