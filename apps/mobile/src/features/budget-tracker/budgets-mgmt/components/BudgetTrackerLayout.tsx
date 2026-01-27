import React, { lazy, Suspense, useEffect, useState } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import { Switch, Route, Redirect } from 'react-router-dom';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { AppHeaderProvider, useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import TabsLayout from './TabsLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetTheme } from '@/features/budget-tracker/hooks/useBudgetTheme';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import './BudgetTrackerLayout.scss';

const BudgetsPage = lazy(
  () => import('@/features/budget-tracker/budgets-mgmt/pages/BudgetsPage'),
);

/**
 * Inner component that renders the header with config from context.
 * Subscribes to selectedBudget$ to provide the budget name as contextName.
 */
const BudgetTrackerLayoutInner: React.FC = () => {
  const { config } = useAppHeaderConfig();
  const { budgetTrackerService } = useApp();
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);

  // Load and apply the selected budget's theme (works on both BudgetsPage and TabsLayout)
  useBudgetTheme();

  // Subscribe to selected budget to show in header
  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => setSelectedBudget(budget),
      error: (error) => console.error('Selected budget subscription error:', error),
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return (
    <IonPage>
      <AppHeader
        onSearch={config.onSearch}
        searchQuery={config.searchQuery}
        filteredCount={config.filteredCount}
        additionalToolbar={config.additionalToolbar}
        featureName={config.featureName}
        contextName={selectedBudget?.nm || config.contextName}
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
