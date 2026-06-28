import React, { useEffect } from 'react';
import { useParams } from 'react-router';
import { IonContent, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react';
import { cartOutline, receiptOutline, restaurantOutline } from 'ionicons/icons';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import './MorePage.scss';

interface RouteParams {
  budgetId: string;
}

/**
 * Budget "More" screen: the home for budget-scoped features that do not warrant
 * their own bottom tab (shopping-list + recipes plan, section 11). Hosts
 * Shopping Lists, Recipes, and Receipts; all are always available.
 */
const MorePage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const setConfig = useSetAppHeaderConfig();

  useEffect(() => {
    setConfig({ featureName: 'More' });
    return () => setConfig({});
  }, [setConfig]);

  const go = (route: string) => navigate(route.replace(':budgetId', budgetId));

  return (
    <IonContent className="eb-content-narrow">
      <IonList>
        <IonItem
          button
          detail
          onClick={() => go(ROUTES.BUDGET_TRACKER_RECEIPTS)}
        >
          <IonIcon slot="start" icon={receiptOutline} />
          <IonLabel>Receipts</IonLabel>
        </IonItem>
        <IonItem
          button
          detail
          onClick={() => go(ROUTES.BUDGET_TRACKER_SHOPPING_LISTS)}
        >
          <IonIcon slot="start" icon={cartOutline} />
          <IonLabel>Shopping Lists</IonLabel>
        </IonItem>
        <IonItem
          button
          detail
          onClick={() => go(ROUTES.BUDGET_TRACKER_RECIPES)}
        >
          <IonIcon slot="start" icon={restaurantOutline} />
          <IonLabel>Recipes</IonLabel>
        </IonItem>
      </IonList>
    </IonContent>
  );
};

export default MorePage;
