import React, { useEffect } from 'react';
import { useParams } from 'react-router';
import { IonContent, IonIcon, IonItem, IonLabel, IonList } from '@ionic/react';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useSelectedBudget } from '@/features/budget-tracker/hooks';
import { moreMenuItemsForMode } from '../moreMenuItems';
import './MorePage.scss';

interface RouteParams {
  budgetId: string;
}

/**
 * Budget "More" screen: the home for budget-scoped features that do not warrant
 * their own bottom tab (shopping-list + recipes plan, section 11). Classic
 * budgets host Shopping Lists, Recipes, and Receipts; receipts-first budgets
 * host History (whose tab slot the Receipts tab took, receipt plan D3) plus
 * Shopping Lists and Recipes. All are always available.
 */
const MorePage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const selectedBudget = useSelectedBudget();
  const receiptsFirst =
    selectedBudget?.id === budgetId && selectedBudget.receiptsFirst === true;

  useEffect(() => {
    setConfig({ featureName: 'More' });
    return () => setConfig({});
  }, [setConfig]);

  const go = (route: string) => navigate(route.replace(':budgetId', budgetId));

  return (
    <IonContent className="eb-content-narrow">
      <IonList>
        {moreMenuItemsForMode(receiptsFirst).map((item) => (
          <IonItem key={item.id} button detail onClick={() => go(item.route)}>
            <IonIcon slot="start" icon={item.icon} />
            <IonLabel>{item.label}</IonLabel>
          </IonItem>
        ))}
      </IonList>
    </IonContent>
  );
};

export default MorePage;
