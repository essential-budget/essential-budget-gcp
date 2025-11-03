import React, { useEffect, useState, lazy, Suspense } from 'react';
import { Switch, Redirect, Route, useParams } from 'react-router-dom';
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
  barChart,
  bulb,
  ellipsisHorizontal,
} from 'ionicons/icons';
import {
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { ROUTES } from '@/core/features/app/Routes';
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
// Lazy load InsightsPage to defer loading AI/opportunities features
const InsightsPage = lazy(
  () => import('@/features/budget-tracker/insights/pages/InsightsPage'),
);
import { useApp } from '@/core/features/app/contexts/AppContext';

interface RouteParams {
  budgetId: string;
}

const TabsContainer: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const { budgetId } = useParams<RouteParams>();

  // State to track data for both rendering and tab enabling/disabling
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    // Central subscriptions for both tab state and component data
    const subscriptions = [
      // Accounts subscription
      budgetTrackerService.accounts$.subscribe({
        next: (newAccounts: Account[] | null) => {
          setAccounts(newAccounts);
        },
        error: (error) => {
          console.error('Error subscribing to accounts:', error);
        },
      }),

      // Categories subscription
      budgetTrackerService.categories$.subscribe({
        next: (newCategories: Category[] | null) => {
          setCategories(newCategories);
        },
        error: (error) => {
          console.error('Error subscribing to categories:', error);
        },
      }),

      // Items subscription
      budgetTrackerService.items$.subscribe({
        next: (newItems: Item[] | null) => {
          setItems(newItems);
        },
        error: (error) => {
          console.error('Error subscribing to items:', error);
        },
      }),
    ];

    // Clean up subscriptions on component unmount
    return () => {
      subscriptions.forEach((sub) => sub.unsubscribe());
    };
  }, [budgetTrackerService]);

  // Tab availability based on actual data
  const hasAccounts = accounts !== null && accounts.length > 0;
  const hasCategories = categories !== null && categories.length > 0;
  const hasItems = items !== null && items.length > 0;

  // Tab enablement based on data dependencies
  const isSetupTabEnabled = true; // Setup tab is always enabled
  const isPlannerTabEnabled = hasAccounts && hasCategories && hasItems;
  const isHistoryTabEnabled = true; // History tab is always enabled
  const isChartsTabEnabled = hasAccounts && hasCategories && hasItems; // Charts need data to display
  const isInsightsTabEnabled = hasAccounts && hasCategories && hasItems; // Insights need budget data to analyze
  const isMoreTabEnabled = true; // More tab is always enabled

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
            path={ROUTES.BUDGET_TRACKER_INSIGHTS}
            render={() => (
              <Suspense fallback={<DelayedSpinner delay={0} />}>
                <InsightsPage />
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
        <IonTabButton
          key={`insights-${isInsightsTabEnabled}`}
          tab="insights"
          href={
            isInsightsTabEnabled
              ? ROUTES.BUDGET_TRACKER_INSIGHTS.replace(':budgetId', budgetId)
              : undefined
          }
          disabled={!isInsightsTabEnabled}
          className={!isInsightsTabEnabled ? 'tab-disabled' : ''}
        >
          <IonIcon icon={bulb} />
          <IonLabel>Insights</IonLabel>
        </IonTabButton>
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
