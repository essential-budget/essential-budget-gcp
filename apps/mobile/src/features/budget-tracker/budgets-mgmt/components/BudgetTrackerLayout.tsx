import React, { lazy, Suspense } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import { Switch, Route, Redirect } from 'react-router-dom';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { AppHeaderProvider, useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import TabsLayout from './TabsLayout';
import './BudgetTrackerLayout.scss';

const BudgetsPage = lazy(
  () => import('@/features/budget-tracker/budgets-mgmt/pages/BudgetsPage'),
);

/**
 * Inner component that renders the header with config from context
 */
const BudgetTrackerLayoutInner: React.FC = () => {
  const { config } = useAppHeaderConfig();

  return (
    <IonPage>
      <AppHeader
        onSearch={config.onSearch}
        searchQuery={config.searchQuery}
        filteredCount={config.filteredCount}
        additionalToolbar={config.additionalToolbar}
      />
      <IonContent scrollY={false} className="budget-tracker-layout-content">
        <Switch>
          <Route
            exact
            path={ROUTES.BUDGET_TRACKER_BUDGETS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <BudgetsPage />
              </Suspense>
            )}
          />
          <Route
            path={ROUTES.BUDGET_TRACKER_TABS}
            component={TabsLayout}
          />
          <Route exact path={ROUTES.BUDGET_TRACKER}>
            <Redirect to={ROUTES.BUDGET_TRACKER_BUDGETS} />
          </Route>
        </Switch>
      </IonContent>
    </IonPage>
  );
};

/**
 * Layout wrapper for all Budget Tracker routes that provides a persistent AppHeader.
 * This ensures the header doesn't flicker when navigating between budgets list and budget tabs.
 */
const BudgetTrackerLayout: React.FC = () => {
  return (
    <AppHeaderProvider>
      <BudgetTrackerLayoutInner />
    </AppHeaderProvider>
  );
};

export default BudgetTrackerLayout;
