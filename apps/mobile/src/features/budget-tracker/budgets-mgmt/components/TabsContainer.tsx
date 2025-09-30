import React, { useEffect, useState } from 'react';
import { Switch, Redirect, Route } from 'react-router-dom';
import {
  IonIcon,
  IonLabel,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
} from '@ionic/react';
import {
  wallet,
  list,
  fileTray,
  calendar,
  ellipsisHorizontal,
} from 'ionicons/icons';
import {
  Account,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { ROUTES } from '@/core/features/app/Routes';
import BudgetRequiredRoute from '@/features/budget-tracker/budgets-mgmt/route-guards/BudgetRequiredRoute';
import AccountsPage from '@/features/budget-tracker/accounts-mgmt/pages/AccountsPage';
import CategoriesPage from '@/features/budget-tracker/categories-mgmt/pages/CategoriesPage';
import ItemsPage from '@/features/budget-tracker/items-mgmt/pages/ItemsPage';
import PlannerPage from '@/features/budget-tracker/planner/pages/PlannerPage';
import MorePage from '@/features/budget-tracker/more/pages/MorePage';
import HistoryPage from '@/features/budget-tracker/history/pages/HistoryPage';
import ChartsPage from '@/features/budget-tracker/charts/pages/ChartsPage';
import './TabsContainer.scss';
import { useApp } from '@/core/features/app/contexts/AppContext';

// Create context to share data between TabsContainer and route components
interface DataContextType {
  accounts: Account[] | null;
  categories: Category[] | null;
  items: Item[] | null;
}

const DataContext = React.createContext<DataContextType>({
  accounts: null,
  categories: null,
  items: null,
});

// Create route components that use the shared context
const AccountsRoute: React.FC = () => {
  const { accounts } = React.useContext(DataContext);

  return (
    <BudgetRequiredRoute
      exact
      path={ROUTES.BUDGET_TRACKER_ACCOUNTS}
      render={(routeProps) => (
        <AccountsPage {...routeProps} accounts={accounts} />
      )}
    />
  );
};

const CategoriesRoute: React.FC = () => {
  const { categories } = React.useContext(DataContext);

  return (
    <BudgetRequiredRoute
      exact
      path={ROUTES.BUDGET_TRACKER_CATEGORIES}
      render={(routeProps) => (
        <CategoriesPage {...routeProps} categories={categories} />
      )}
    />
  );
};

const ItemsRoute: React.FC = () => {
  const { items } = React.useContext(DataContext);

  return (
    <BudgetRequiredRoute
      exact
      path={ROUTES.BUDGET_TRACKER_ITEMS}
      render={(routeProps) => <ItemsPage {...routeProps} items={items} />}
    />
  );
};

const TabsContainer: React.FC = () => {
  const { budgetTrackerService } = useApp();

  // State to track data for both rendering and tab enabling/disabling
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [hasHistoryItems, setHasHistoryItems] = useState<boolean>(false);

  // Create context value
  const contextValue = {
    accounts,
    categories,
    items,
  };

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

      // History items subscription - only check if there are items for the tab
      // The subscription for the grid needs to be in useFirestoreSearch where
      // it can track when isSearching reliably.
      budgetTrackerService.historyItems$.subscribe({
        next: (newHistoryItems) => {
          setHasHistoryItems(
            newHistoryItems !== null && newHistoryItems.length > 0,
          );
        },
        error: (error) => {
          console.error('Error subscribing to history items:', error);
        },
      }),
    ];

    // Clean up subscriptions on component unmount
    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  // Tab availability based on actual data
  const hasAccounts = accounts !== null && accounts.length > 0;
  const hasCategories = categories !== null && categories.length > 0;
  const hasItems = items !== null && items.length > 0;

  // Tab enablement based on data dependencies
  const isCategoriesTabEnabled = hasAccounts;
  const isItemsTabEnabled = hasAccounts && hasCategories;
  const isPlannerTabEnabled = hasAccounts && hasCategories && hasItems;
  const isMoreTabEnabled = true; // More tab is always enabled

  return (
    <DataContext.Provider value={contextValue}>
      <IonTabs>
        <IonRouterOutlet>
          <Switch>
            {/* Use the route components that access the shared context */}
            <Route
              path={ROUTES.BUDGET_TRACKER_ACCOUNTS}
              component={AccountsRoute}
            />
            <Route
              path={ROUTES.BUDGET_TRACKER_CATEGORIES}
              component={CategoriesRoute}
            />
            <Route path={ROUTES.BUDGET_TRACKER_ITEMS} component={ItemsRoute} />

            <BudgetRequiredRoute
              exact
              path={ROUTES.BUDGET_TRACKER_PLANNER}
              component={PlannerPage}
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
              path={ROUTES.BUDGET_TRACKER_CHARTS}
              component={ChartsPage}
            />
            <Redirect
              from={ROUTES.BUDGET_TRACKER_TABS}
              to={ROUTES.BUDGET_TRACKER_ACCOUNTS}
            />
          </Switch>
        </IonRouterOutlet>
        <IonTabBar slot="bottom" className="tabs-bar">
          <IonTabButton tab="accounts" href={ROUTES.BUDGET_TRACKER_ACCOUNTS}>
            <IonIcon icon={wallet} />
            <IonLabel>Accounts</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="categories"
            href={
              isCategoriesTabEnabled
                ? ROUTES.BUDGET_TRACKER_CATEGORIES
                : undefined
            }
            disabled={!isCategoriesTabEnabled}
            className={!isCategoriesTabEnabled ? 'tab-disabled' : ''}
          >
            <IonIcon icon={fileTray} />
            <IonLabel>Categories</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="items"
            href={isItemsTabEnabled ? ROUTES.BUDGET_TRACKER_ITEMS : undefined}
            disabled={!isItemsTabEnabled}
            className={!isItemsTabEnabled ? 'tab-disabled' : ''}
          >
            <IonIcon icon={list} />
            <IonLabel>Items</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="planner"
            href={
              isPlannerTabEnabled ? ROUTES.BUDGET_TRACKER_PLANNER : undefined
            }
            disabled={!isPlannerTabEnabled}
            className={!isPlannerTabEnabled ? 'tab-disabled' : ''}
          >
            <IonIcon icon={calendar} />
            <IonLabel>Planner</IonLabel>
          </IonTabButton>
          <IonTabButton
            tab="more"
            href={ROUTES.BUDGET_TRACKER_MORE}
            disabled={!isMoreTabEnabled}
            className={!isMoreTabEnabled ? 'tab-disabled' : ''}
          >
            <IonIcon icon={ellipsisHorizontal} />
            <IonLabel>More</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonTabs>
    </DataContext.Provider>
  );
};

export default TabsContainer;
