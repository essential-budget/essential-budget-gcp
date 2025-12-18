import React, { useEffect, useState, lazy, Suspense, useCallback } from 'react';
import { Switch, Redirect, useParams } from 'react-router-dom';
import {
  IonIcon,
  IonLabel,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
} from '@ionic/react';
import {
  construct,
  calendar,
  time,
  barChart /*pricetag*/,
} from 'ionicons/icons';
import { combineLatest } from 'rxjs';
import { ROUTES } from '@/core/features/app/Routes';
import { useNavigation } from '@/core/hooks/useNavigation';
import BudgetRequiredRoute from '@/features/budget-tracker/budgets-mgmt/route-guards/BudgetRequiredRoute';
import AccountsPage from '@/features/budget-tracker/setup/pages/AccountsPage';
import CategoriesPage from '@/features/budget-tracker/setup/pages/CategoriesPage';
import ItemsPage from '@/features/budget-tracker/setup/pages/ItemsPage';
import MorePage from '@/features/budget-tracker/more/pages/MorePage';
import HistoryPage from '@/features/budget-tracker/history/pages/HistoryPage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import './TabsContainer.scss';

// Lazy load ChartsPage to defer loading chart libraries (d3)
const ChartsPage = lazy(
  () => import('@/features/budget-tracker/reports/pages/ChartsPage'),
);
// Lazy load PlannerPage to defer loading ExportService (saves ~940 kB initial bundle)
const PlannerPage = lazy(
  () => import('@/features/budget-tracker/planner/pages/PlannerPage'),
);
// Lazy load OffersPage to defer loading AI/offers features
const OffersPage = lazy(
  () => import('@/features/budget-tracker/insights/pages/Offers'),
);
import { useApp } from '@/core/features/app/contexts/AppContext';

interface RouteParams {
  budgetId: string;
}

const TabsContainer: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const { budgetId } = useParams<RouteParams>();

  // Note: useBudgetTheme() is called at BudgetTrackerLayout level to handle
  // theme changes on both BudgetsPage (budget selection) and here (TabsContainer)

  // Use single state for tab enablement derived from combined observables
  // This ensures all three data sources are in sync before enabling tabs
  const [isDataTabsEnabled, setIsDataTabsEnabled] = useState(false);

  useEffect(() => {
    // Use combineLatest to ensure all observables emit together
    // This prevents tab flicker from out-of-order state updates
    const subscription = combineLatest([
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
      budgetTrackerService.items$,
    ]).subscribe({
      next: ([accounts, categories, items]) => {
        const hasAccounts = accounts !== null && accounts.length > 0;
        const hasCategories = categories !== null && categories.length > 0;
        const hasItems = items !== null && items.length > 0;
        setIsDataTabsEnabled(hasAccounts && hasCategories && hasItems);
      },
      error: (error) => {
        console.error('Error subscribing to budget data:', error);
        setIsDataTabsEnabled(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Tab enablement based on data dependencies
  const isSetupTabEnabled = true; // Setup tab is always enabled
  const isPlannerTabEnabled = isDataTabsEnabled;
  const isHistoryTabEnabled = true; // History tab is always enabled
  const isChartsTabEnabled = isDataTabsEnabled; // Charts need data to display
  // const isOffersTabEnabled = isDataTabsEnabled; // Offers need budget data to analyze

  return (
    <IonTabs>
      <IonRouterOutlet>
        <Switch>
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_ACCOUNTS}
            component={AccountsPage}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_CATEGORIES}
            component={CategoriesPage}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_ITEMS}
            component={ItemsPage}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_PLANNER}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <PlannerPage />
              </Suspense>
            )}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_MORE}
            component={MorePage}
          />
          <BudgetRequiredRoute
            path={ROUTES.BUDGET_TRACKER_HISTORY}
            component={HistoryPage}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_REPORTS_CHART}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <ChartsPage />
              </Suspense>
            )}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_REPORTS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <ChartsPage />
              </Suspense>
            )}
          />
          <BudgetRequiredRoute
            exact
            path={ROUTES.BUDGET_TRACKER_OFFERS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <OffersPage />
              </Suspense>
            )}
          />
          <Redirect
            from={ROUTES.BUDGET_TRACKER_SETUP}
            to={ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId)}
          />
          <Redirect
            from={ROUTES.BUDGET_TRACKER_TABS}
            to={ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId)}
          />
        </Switch>
      </IonRouterOutlet>
      <IonTabBar slot="bottom" className="tabs-bar">
        <IonTabButton
          tab="setup"
          href={ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId)}
          disabled={!isSetupTabEnabled}
          className={!isSetupTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={construct} />
          <IonLabel>Setup</IonLabel>
        </IonTabButton>
        <IonTabButton
          key={`planner-${isPlannerTabEnabled}`}
          tab="planner"
          href={
            isPlannerTabEnabled
              ? ROUTES.BUDGET_TRACKER_PLANNER.replace(':budgetId', budgetId)
              : undefined
          }
          disabled={!isPlannerTabEnabled}
          className={!isPlannerTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={calendar} />
          <IonLabel>Planner</IonLabel>
        </IonTabButton>
        <IonTabButton
          tab="history"
          href={ROUTES.BUDGET_TRACKER_HISTORY.replace(':budgetId', budgetId)}
          disabled={!isHistoryTabEnabled}
          className={!isHistoryTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={time} />
          <IonLabel>History</IonLabel>
        </IonTabButton>
        <IonTabButton
          key={`reports-${isChartsTabEnabled}`}
          tab="reports"
          href={
            isChartsTabEnabled
              ? ROUTES.BUDGET_TRACKER_REPORTS.replace(':budgetId', budgetId)
              : undefined
          }
          disabled={!isChartsTabEnabled}
          className={!isChartsTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={barChart} />
          <IonLabel>Reports</IonLabel>
        </IonTabButton>
        {/* <IonTabButton
          key={`offers-${isOffersTabEnabled}`}
          tab="offers"
          href={
            isOffersTabEnabled
              ? ROUTES.BUDGET_TRACKER_OFFERS.replace(':budgetId', budgetId)
              : undefined
          }
          disabled={!isOffersTabEnabled}
          className={!isOffersTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={pricetag} />
          <IonLabel>Offers</IonLabel>
        </IonTabButton> */}
        {/* <IonTabButton
          tab="more"
          href={ROUTES.BUDGET_TRACKER_MORE.replace(':budgetId', budgetId)}
          disabled={!isMoreTabEnabled}
          className={!isMoreTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={ellipsisHorizontal} />
          <IonLabel>More</IonLabel>
        </IonTabButton> */}
      </IonTabBar>
    </IonTabs>
  );
};

export default TabsContainer;
