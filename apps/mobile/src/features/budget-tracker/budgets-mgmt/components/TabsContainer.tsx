import React, { useEffect, useMemo, useState, Suspense, useRef } from 'react';
import { lazyWithRetry } from '@/core/utils/lazyWithRetry';
import {
  Switch,
  Redirect,
  useParams,
  Route,
  useHistory,
  useLocation,
} from 'react-router-dom';
import {
  IonLabel,
  IonRouterOutlet,
  IonTabBar,
  IonTabButton,
  IonTabs,
  IonButton,
  IonList,
  IonItem,
} from '@ionic/react';
import Popover from '@/core/components/Popover/Popover';
import {
  constructOutline,
  calendarOutline,
  timeOutline,
  barChartOutline,
  ellipsisHorizontal,
  receiptOutline,
} from 'ionicons/icons';
import { Capacitor } from '@capacitor/core';
import { Icon } from '@/core/components/Icon';
import { combineLatest } from 'rxjs';
import { ROUTES } from '@/core/features/app/Routes';
import AccountsPage from '@/features/budget-tracker/setup/pages/AccountsPage';
import CategoriesPage from '@/features/budget-tracker/setup/pages/CategoriesPage';
import FlowsPage from '@/features/budget-tracker/setup/pages/FlowsPage';
import MorePage from '@/features/budget-tracker/more/pages/MorePage';
import { moreMenuItemsForMode } from '@/features/budget-tracker/more/moreMenuItems';
import { useSelectedBudget } from '@/features/budget-tracker/hooks';
import HistoryPage from '@/features/budget-tracker/history/pages/HistoryPage';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import OfflineMessage from '@/core/components/OfflineMessage';
import { useOnlineStatus } from '@/core/hooks/useOnlineStatus';
import { ApiErrorHandler } from '@eb-app/sse-client';
import './TabsContainer.scss';

// Lazy load ChartsPage to defer loading chart libraries (d3)
const ChartsPage = lazyWithRetry(
  () => import('@/features/budget-tracker/reports/pages/ChartsPage'),
);
// Lazy load PlannerPage to defer loading ExportService (saves ~940 kB initial bundle)
const ReceiptsPage = lazyWithRetry(
  () => import('@/features/receipts/pages/ReceiptsPage'),
);
const ReceiptDetailPage = lazyWithRetry(
  () => import('@/features/receipts/pages/ReceiptDetailPage'),
);
const PlannerPage = lazyWithRetry(
  () => import('@/features/budget-tracker/planner/pages/PlannerPage'),
);
const ShoppingListsPage = lazyWithRetry(
  () => import('@/features/shopping/pages/ShoppingListsPage'),
);
const ShoppingListDetailPage = lazyWithRetry(
  () => import('@/features/shopping/pages/ShoppingListDetailPage'),
);
const RecipesPage = lazyWithRetry(
  () => import('@/features/shopping/pages/RecipesPage'),
);
const RecipeDetailPage = lazyWithRetry(
  () => import('@/features/shopping/pages/RecipeDetailPage'),
);
import { useApp } from '@/core/features/app/contexts/AppContext';
import { selectedTabForPath } from './selectedTab';
import { BudgetEntryBootstrapService } from '@/features/budget-tracker/services/BudgetEntryBootstrapService';

interface RouteParams {
  budgetId: string;
}

type LoadingState = 'loading' | 'ready' | 'error';

const TabsContainer: React.FC = () => {
  const { budgetTrackerService } = useApp();
  // The fly-out "More" menu is for the web app (at any window width); only the
  // installed native apps keep the full More page (the right pattern for a bottom
  // tab on a phone). Gate on platform, never on screen width.
  const isNative = Capacitor.isNativePlatform();
  const { budgetId } = useParams<RouteParams>();
  const history = useHistory();
  const location = useLocation();
  const isOnline = useOnlineStatus();

  // Workflow mode (receipt plan D3): receipts-first budgets get the Receipts
  // tab first and History under More; classic budgets are unchanged. The
  // selected budget is hydrated by both entry paths (full selectBudget and the
  // lightweight selectBudgetContext) before the tab bar renders; the id check
  // keeps a stale previously-selected budget from leaking its mode across a
  // budget switch.
  const selectedBudget = useSelectedBudget();
  const receiptsFirst =
    selectedBudget?.id === budgetId && selectedBudget.receiptsFirst === true;

  // Determine which tab is selected based on current path (pure, tested helper).
  const selectedTab = selectedTabForPath(location.pathname, receiptsFirst);

  // Budget loading state
  const [loadingState, setLoadingState] = useState<LoadingState>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const errorHandlerRef = useRef(new ApiErrorHandler());
  const loadingBudgetIdRef = useRef<string | null>(null);
  const loadingProfileRef = useRef<string | null>(null);

  // Note: useBudgetTheme() is called at BudgetTrackerLayout level to handle
  // theme changes on both BudgetsPage (budget selection) and here (TabsContainer)

  // Use single state for tab enablement derived from combined observables
  // This ensures all three data sources are in sync before enabling tabs
  const [isDataTabsEnabled, setIsDataTabsEnabled] = useState(false);
  // Web only: the "More" tab opens a popover instead of navigating to the full
  // More page. We anchor it to the tab element with the floating-ui Popover,
  // whose flip/shift keeps it above the tab and on-screen (Ionic's own popover
  // anchoring placed it inconsistently, sometimes off-screen).
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreTabRef = useRef<HTMLElement | null>(null);

  const includeProfile = useMemo(
    () => BudgetEntryBootstrapService.resolveIncludesForPath(location.pathname),
    [location.pathname],
  );
  const profileKey = includeProfile.join(',');
  // Only a route that consumes planner events needs the full selectBudget()
  // (its event recalculation runs off the 'changes' slice). A profile carrying
  // entities but no 'changes' (receipts: categories + flows for the Map
  // pickers) loads through the lighter selectBudgetContext with its includes.
  const routeNeedsCoreData = includeProfile.includes('changes');
  const hasBudgetContext = budgetTrackerService.hasBudgetContext(budgetId);
  const hasCoreBudgetData = budgetTrackerService.hasCoreBudgetData(budgetId);
  const isRouteDataReady = routeNeedsCoreData
    ? hasBudgetContext && hasCoreBudgetData
    : budgetTrackerService.hasBudgetProfileData(budgetId, includeProfile);

  // Load the profile required by the current route. Receipt routes load access
  // context plus categories + flows (the Map pickers' options) without the
  // planner core; every route that can consume planner events goes through
  // full selectBudget(), whose promise resolves after event recalculation.
  useEffect(() => {
    // Prevent duplicate loads for the same budget
    if (
      loadingBudgetIdRef.current === budgetId &&
      loadingProfileRef.current === profileKey
    ) {
      return;
    }

    loadingBudgetIdRef.current = budgetId;
    loadingProfileRef.current = profileKey;
    setLoadingState('loading');
    setErrorMessage(null);

    if (isRouteDataReady) {
      setLoadingState('ready');
      return;
    }

    const selection = routeNeedsCoreData
      ? budgetTrackerService.selectBudget(budgetId)
      : budgetTrackerService.selectBudgetContext(budgetId, includeProfile);
    selection
      .then(() => {
        // Verify we're still loading this budget (not stale)
        if (
          loadingBudgetIdRef.current === budgetId &&
          loadingProfileRef.current === profileKey
        ) {
          setLoadingState('ready');
        }
      })
      .catch((error) => {
        // Verify we're still loading this budget (not stale)
        if (
          loadingBudgetIdRef.current === budgetId &&
          loadingProfileRef.current === profileKey
        ) {
          console.error('[TabsContainer] Failed to load budget:', error);
          const sanitized = errorHandlerRef.current.sanitize(error);
          setErrorMessage(sanitized.message);
          setLoadingState('error');
        }
      });
  }, [
    budgetId,
    budgetTrackerService,
    includeProfile,
    isRouteDataReady,
    location.pathname,
    profileKey,
    routeNeedsCoreData,
  ]);

  useEffect(() => {
    // Use combineLatest to ensure all observables emit together
    // This prevents tab flicker from out-of-order state updates
    const subscription = combineLatest([
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
      budgetTrackerService.flows$,
    ]).subscribe({
      next: ([accounts, categories, flows]) => {
        const hasAccounts = accounts !== null && accounts.length > 0;
        const hasCategories = categories !== null && categories.length > 0;
        const hasFlows = flows !== null && flows.length > 0;
        setIsDataTabsEnabled(hasAccounts && hasCategories && hasFlows);
      },
      error: (error) => {
        console.error('Error subscribing to budget data:', error);
        setIsDataTabsEnabled(false);
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Handle access revocation via SSE - redirect to budgets list when user loses access
  useEffect(() => {
    const subscription = budgetTrackerService.budgetAccessRevoked$.subscribe({
      next: (revokedBudgetId) => {
        if (revokedBudgetId === budgetId) {
          // Access to current budget was revoked - show error and redirect
          setErrorMessage('Your access to this budget has been revoked.');
          setLoadingState('error');
        }
      },
    });

    return () => subscription.unsubscribe();
  }, [budgetId, budgetTrackerService]);

  // Handle retry
  const handleRetry = () => {
    loadingBudgetIdRef.current = null; // Reset to allow reload
    loadingProfileRef.current = null;
    setLoadingState('loading');
    setErrorMessage(null);

    const selection = routeNeedsCoreData
      ? budgetTrackerService.selectBudget(budgetId)
      : budgetTrackerService.selectBudgetContext(budgetId, includeProfile);
    selection
      .then(() => {
        setLoadingState('ready');
      })
      .catch((error) => {
        console.error('[TabsContainer] Retry failed:', error);
        const sanitized = errorHandlerRef.current.sanitize(error);
        setErrorMessage(sanitized.message);
        setLoadingState('error');
      });
  };

  // Handle go back to budgets
  const handleGoBack = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  // A core route reached from a lightweight receipt route must not render for
  // one frame with null/stale planner inputs before the effect above runs.
  if (
    loadingState === 'loading' ||
    (loadingState === 'ready' && !isRouteDataReady)
  ) {
    return <DelayedSpinner delay={0} />;
  }

  // Show error state
  if (loadingState === 'error') {
    // If offline, show offline message instead of generic error
    if (!isOnline) {
      return <OfflineMessage onRetry={handleRetry} />;
    }
    return (
      <div className="budget-load-error">
        <h2>Unable to Load Budget</h2>
        <p>{errorMessage || 'An unexpected error occurred.'}</p>
        <div className="error-actions">
          <IonButton onClick={handleRetry}>Retry</IonButton>
          <IonButton fill="outline" onClick={handleGoBack}>
            Back to Budgets
          </IonButton>
        </div>
      </div>
    );
  }

  // Tab enablement based on data dependencies
  const isSetupTabEnabled = true; // Setup tab is always enabled
  // From a lightweight route, keep these navigation controls available so a
  // click can start the full load. The destination remains synchronously gated
  // above until selectBudget() has completed event recalculation.
  const canNavigateToCoreData = !routeNeedsCoreData && isRouteDataReady;
  const isPlannerTabEnabled = isDataTabsEnabled || canNavigateToCoreData;
  const isHistoryTabEnabled = true; // History tab is always enabled
  // Reports is ALWAYS enabled (owner, 2026-08-07). It hosts the receipt reports
  // (Overview, Spending, Price History, Stores & Savings, Area Prices, Recaps),
  // which read only scanned receipts and need no accounts, categories, or
  // flows: someone who scans receipts for the reports, shopping lists, and
  // recipe costs must not be locked out of them by a budget they never set up.
  // The reports that DO need budget data are disabled inside the reports menu
  // instead (ChartsPage), which is a precise gate rather than a whole tab.
  const isChartsTabEnabled = true;
  const isMoreTabEnabled = true; // More hosts Shopping Lists (works with zero data)

  const handleTabClick = (url: string) => {
    history.push(url.replace(':budgetId', budgetId));
  };

  return (
    <>
      <IonTabs>
        <IonRouterOutlet>
          <Switch>
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_ACCOUNTS}
              component={AccountsPage}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_CATEGORIES}
              component={CategoriesPage}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_ITEMS}
              component={FlowsPage}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_PLANNER_VIEW}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <PlannerPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_PLANNER}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <PlannerPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_MORE}
              component={MorePage}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_SHOPPING_LIST_DETAIL}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ShoppingListDetailPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_SHOPPING_LISTS}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ShoppingListsPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_RECIPE_DETAIL}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <RecipeDetailPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_RECIPES}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <RecipesPage />
                </Suspense>
              )}
            />
            <Route
              path={ROUTES.BUDGET_TRACKER_HISTORY}
              component={HistoryPage}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_RECEIPT_DETAIL}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ReceiptDetailPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_RECEIPTS}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ReceiptsPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ChartsPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_REPORTS_CHART}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ChartsPage />
                </Suspense>
              )}
            />
            <Route
              exact
              path={ROUTES.BUDGET_TRACKER_REPORTS}
              render={() => (
                <Suspense fallback={<DelayedSpinner delay={0} />}>
                  <ChartsPage />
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
          {receiptsFirst && (
            <IonTabButton
              tab="receipts"
              selected={selectedTab === 'receipts'}
              onClick={() => handleTabClick(ROUTES.BUDGET_TRACKER_RECEIPTS)}
            >
              <Icon ionIcon={receiptOutline} />
              <IonLabel>Receipts</IonLabel>
            </IonTabButton>
          )}
          <IonTabButton
            tab="setup"
            selected={selectedTab === 'setup'}
            onClick={() => handleTabClick(ROUTES.BUDGET_TRACKER_SETUP)}
            disabled={!isSetupTabEnabled}
            className={!isSetupTabEnabled ? 'tab-disabled' : ''}
          >
            <Icon ionIcon={constructOutline} />
            <IonLabel>Setup</IonLabel>
          </IonTabButton>
          <IonTabButton
            key={`planner-${isPlannerTabEnabled}`}
            tab="planner"
            selected={selectedTab === 'planner'}
            onClick={() => handleTabClick(ROUTES.BUDGET_TRACKER_PLANNER)}
            disabled={!isPlannerTabEnabled}
            className={!isPlannerTabEnabled ? 'tab-disabled' : ''}
          >
            <Icon ionIcon={calendarOutline} />
            <IonLabel>Planner</IonLabel>
          </IonTabButton>
          <IonTabButton
            key={`reports-${isChartsTabEnabled}`}
            tab="reports"
            selected={selectedTab === 'reports'}
            onClick={() => handleTabClick(ROUTES.BUDGET_TRACKER_REPORTS)}
            disabled={!isChartsTabEnabled}
            className={!isChartsTabEnabled ? 'tab-disabled' : ''}
          >
            <Icon ionIcon={barChartOutline} />
            <IonLabel>Reports</IonLabel>
          </IonTabButton>
          {!receiptsFirst && (
            <IonTabButton
              tab="history"
              selected={selectedTab === 'history'}
              onClick={() => handleTabClick(ROUTES.BUDGET_TRACKER_HISTORY)}
              disabled={!isHistoryTabEnabled}
              className={!isHistoryTabEnabled ? 'tab-disabled' : ''}
            >
              <Icon ionIcon={timeOutline} />
              <IonLabel>History</IonLabel>
            </IonTabButton>
          )}
          <IonTabButton
            tab="more"
            selected={selectedTab === 'more'}
            onClick={() => {
              // Native app: navigate to the full More page (the right pattern for
              // a bottom tab on a phone). Web: anchor the popover to this tab.
              if (isNative) {
                handleTabClick(ROUTES.BUDGET_TRACKER_MORE);
                return;
              }
              moreTabRef.current = document.querySelector(
                'ion-tab-button[tab="more"]',
              );
              setMoreMenuOpen(true);
            }}
            disabled={!isMoreTabEnabled}
            className={!isMoreTabEnabled ? 'tab-disabled' : ''}
          >
            <Icon ionIcon={ellipsisHorizontal} />
            <IonLabel>More</IonLabel>
          </IonTabButton>
        </IonTabBar>
      </IonTabs>
      {!isNative && (
        <Popover
          isOpen={moreMenuOpen}
          onClose={() => setMoreMenuOpen(false)}
          triggerRef={moreTabRef}
          placement="top"
          width={240}
          className="more-tab-popover"
        >
          <IonList lines="none">
            {moreMenuItemsForMode(receiptsFirst).map((item) => (
              <IonItem
                key={item.id}
                button
                detail={false}
                onClick={() => {
                  setMoreMenuOpen(false);
                  handleTabClick(item.route);
                }}
              >
                <Icon slot="start" ionIcon={item.icon} />
                <IonLabel>{item.label}</IonLabel>
              </IonItem>
            ))}
          </IonList>
        </Popover>
      )}
    </>
  );
};

export default TabsContainer;
