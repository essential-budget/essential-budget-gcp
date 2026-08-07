import React, { Suspense, useEffect, useState } from 'react';
import { lazyWithRetry } from '@/core/utils/lazyWithRetry';
import { IonPage, IonContent } from '@ionic/react';
import { Switch, Route, Redirect } from 'react-router-dom';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import {
  AppHeaderProvider,
  useAppHeaderConfigValue,
} from '@/core/components/AppHeader/AppHeaderContext';
import { ROUTES } from '@/core/features/app/Routes';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import TabsLayout from './TabsLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useBudgetTheme } from '@/features/budget-tracker/hooks/useBudgetTheme';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import './BudgetTrackerLayout.scss';

const BudgetsPage = lazyWithRetry(
  () => import('@/features/budget-tracker/budgets-mgmt/pages/BudgetsPage'),
);

/**
 * Header component: the ONLY part of the layout that consumes the header
 * config value and the selected-budget name. Isolating it here (R-M2) means
 * page setConfig commits (search keystroke flushes, filtered counts) and
 * budget-name changes re-render just this header, not the route Switch
 * below, which previously re-rendered the entire active page subtree
 * (ag-grid included) on every commit.
 */
const BudgetTrackerHeader: React.FC = () => {
  const config = useAppHeaderConfigValue();
  const { budgetTrackerService } = useApp();
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);

  // Subscribe to selected budget to show in header
  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => setSelectedBudget(budget),
      error: (error) =>
        console.error('Selected budget subscription error:', error),
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // A page that sets its own contextName (e.g. Receipts -> "Receipts") overrides
  // the budget name in the chip; otherwise the selected budget name shows.
  return (
    <AppHeader
      onSearch={config.onSearch}
      searchQuery={config.searchQuery}
      filteredCount={config.filteredCount}
      additionalToolbar={config.additionalToolbar}
      featureName={config.featureName}
      contextName={config.contextName ?? selectedBudget?.nm}
    />
  );
};

/**
 * Inner layout: renders the header sibling-to the routes, consuming nothing
 * that churns per keystroke.
 */
const BudgetTrackerLayoutInner: React.FC = () => {
  // Load and apply the selected budget's theme (works on both BudgetsPage and TabsLayout)
  useBudgetTheme();

  return (
    <IonPage>
      <BudgetTrackerHeader />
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
          <Route path={ROUTES.BUDGET_TRACKER_TABS} component={TabsLayout} />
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
