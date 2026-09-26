import React, { useState, useEffect, useMemo } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import {
  calculatorOutline,
  colorPaletteOutline,
  brushOutline,
  notificationsOutline,
  lockClosedOutline,
  peopleOutline,
  globeOutline,
  receiptOutline,
  cartOutline,
  restaurantOutline,
} from 'ionicons/icons';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { useHistory } from 'react-router-dom';
import { useApp } from '@/core/features/app/contexts/AppContext';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { useOnlineStatus } from '@/core/hooks/useOnlineStatus';
import { ROUTES } from '@/core/features/app/Routes';
import { useNotifications } from '@/core/features/notifications/contexts/NotificationContext';
import { getNotificationTitle } from '@/core/features/notifications/components/NotificationItem';
import { NOTIFICATION_LOAD_ERROR_TITLE } from '@/core/features/notifications/components/NotificationLoadState';
import HomeCard, { HomeCardItem } from '../components/HomeCard';
import RecentHomeCard from '../components/RecentHomeCard';
import BudgetClickSettingsModal from '../components/BudgetClickSettingsModal';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { useHomeDashboard } from '../hooks/useHomeDashboard';
import './HomePage.scss';

const HomePage: React.FC = () => {
  const history = useHistory();
  const { budgets, budgetListState, retryBudgetList, isPostgresUserReady } =
    useApp();
  const isOnline = useOnlineStatus();
  const {
    notifications,
    notificationError,
    loadStatus: notificationLoadStatus,
    refreshNotifications,
  } = useNotifications();
  const [isBudgetSettingsOpen, setIsBudgetSettingsOpen] = useState(false);
  const [budgetClickDestination, setBudgetClickDestination] =
    useState('planner');
  const dashboard = useHomeDashboard(isPostgresUserReady);

  // Load budget click destination preference
  useEffect(() => {
    const loadBudgetClickDestination = async () => {
      const destination = await StorageUtils.getBudgetClickDestination();
      setBudgetClickDestination(destination);
    };
    loadBudgetClickDestination();
  }, []);

  // Map data to HomeCardItem format
  const budgetItems: HomeCardItem[] | null = useMemo(() => {
    if (!budgets) return null;
    return budgets.map((b) => {
      // Determine icon based on access type
      let icon: string;
      if (b.acc === ACCESS_TYPE.PUBLIC) {
        icon = globeOutline;
      } else if (b.acc === ACCESS_TYPE.SHARED) {
        icon = peopleOutline;
      } else {
        icon = lockClosedOutline;
      }
      return { id: b.id, label: b.nm, icon };
    });
  }, [budgets]);

  const themeItems: HomeCardItem[] | null = useMemo(() => {
    if (!dashboard) return null;
    return dashboard.themes
      .filter((theme) => !theme.pub)
      .map((theme) => ({ id: theme.id, label: theme.nm }));
  }, [dashboard]);

  const iconSetItems: HomeCardItem[] | null = useMemo(() => {
    if (!dashboard) return null;
    return dashboard.iconSets
      .filter((iconSet) => !iconSet.pub)
      .map((iconSet) => ({ id: iconSet.id, label: iconSet.nm }));
  }, [dashboard]);

  const notificationItems: HomeCardItem[] | null = useMemo(() => {
    // Show loading state while initially loading (notifications is null)
    if (notifications === null) return null;
    return notifications.map((n) => ({
      id: n.id,
      label: getNotificationTitle(n),
    }));
  }, [notifications]);

  const showBudgetLoadError =
    budgets === null && budgetListState.status === 'error';
  const budgetLoadErrorMessage = !isOnline
    ? 'Your budgets could not load while offline.'
    : (budgetListState.error?.message ??
      'Your budgets could not load. Try again.');
  // The context's one load status decides; the card never re-derives it.
  const notificationLoadErrorMessage =
    notificationLoadStatus === 'error'
      ? (notificationError ?? undefined)
      : undefined;

  // Click handlers
  const handleBudgetClick = (item: HomeCardItem) => {
    const budgetId = item.id;

    if (budgetClickDestination === 'planner') {
      history.push(
        ROUTES.BUDGET_TRACKER_PLANNER_VIEW.replace(
          ':budgetId',
          budgetId,
        ).replace(':viewMode', 'grid'),
      );
    } else if (budgetClickDestination === 'calendar') {
      history.push(
        ROUTES.BUDGET_TRACKER_PLANNER_VIEW.replace(
          ':budgetId',
          budgetId,
        ).replace(':viewMode', 'calendar'),
      );
    } else if (budgetClickDestination.startsWith('chart:')) {
      const chartId = budgetClickDestination.replace('chart:', '');
      const route =
        chartId === 'subscriptions'
          ? ROUTES.BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS.replace(
              ':budgetId',
              budgetId,
            )
          : ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
              ':budgetId',
              budgetId,
            ).replace(':chartName', chartId);
      history.push(route);
    } else {
      // Fallback to planner grid
      history.push(
        ROUTES.BUDGET_TRACKER_PLANNER_VIEW.replace(
          ':budgetId',
          budgetId,
        ).replace(':viewMode', 'grid'),
      );
    }
  };

  const handleBudgetSettingsClick = () => {
    setIsBudgetSettingsOpen(true);
  };

  const handleBudgetsHeaderClick = () => {
    history.push(ROUTES.BUDGET_TRACKER_BUDGETS);
  };

  const handleThemeClick = (item: HomeCardItem) => {
    history.push(`${ROUTES.THEMES}?selected=${item.id}`);
  };

  const handleThemesHeaderClick = () => {
    history.push(ROUTES.THEMES);
  };

  const handleIconSetClick = (item: HomeCardItem) => {
    history.push(ROUTES.ICON_SET_DETAIL.replace(':iconSetId', item.id));
  };

  const handleIconSetsHeaderClick = () => {
    history.push(ROUTES.ICON_SETS);
  };

  const handleNotificationClick = () => {
    history.push(ROUTES.USER_NOTIFICATIONS);
  };

  const handleNotificationsHeaderClick = () => {
    history.push(ROUTES.USER_NOTIFICATIONS);
  };

  return (
    <IonPage>
      <AppHeader contextName="Dashboard" />
      <IonContent scrollY={true}>
        <div className="home-page">
          <div className="home-cards-grid">
            <HomeCard
              title="Budgets"
              icon={calculatorOutline}
              count={budgets?.length ?? 0}
              items={budgetItems}
              emptyTitle="No budgets yet"
              emptyMessage="Create a budget to start tracking your finances."
              onItemClick={handleBudgetClick}
              onHeaderClick={handleBudgetsHeaderClick}
              ariaLabel="Go to Budgets"
              onSettingsClick={handleBudgetSettingsClick}
              emptyActionLabel="Create Budget"
              onEmptyAction={handleBudgetsHeaderClick}
              errorTitle="Budgets unavailable"
              errorMessage={
                showBudgetLoadError ? budgetLoadErrorMessage : undefined
              }
              onRetry={showBudgetLoadError ? retryBudgetList : undefined}
            />

            <RecentHomeCard
              recent={dashboard?.recentReceipts ?? null}
              title="Recent Receipts"
              icon={receiptOutline}
              ariaLabel="Open Receipts in a budget"
              emptyTitle="No receipts yet"
              emptyMessage="Scan a receipt and your most recent ones show here."
              headerRoute={ROUTES.BUDGET_TRACKER_RECEIPTS}
              headerLabel="Receipts"
              buildDetailRoute={(budgetId, itemId) =>
                ROUTES.BUDGET_TRACKER_RECEIPT_DETAIL.replace(
                  ':budgetId',
                  budgetId,
                ).replace(':receiptId', itemId)
              }
            />

            <RecentHomeCard
              recent={dashboard?.recentShoppingLists ?? null}
              title="Recent Shopping Lists"
              icon={cartOutline}
              ariaLabel="Open Shopping Lists in a budget"
              emptyTitle="No shopping lists yet"
              emptyMessage="Create a list and your most recent ones show here."
              headerRoute={ROUTES.BUDGET_TRACKER_SHOPPING_LISTS}
              headerLabel="Shopping Lists"
              buildDetailRoute={(budgetId, itemId) =>
                ROUTES.BUDGET_TRACKER_SHOPPING_LIST_DETAIL.replace(
                  ':budgetId',
                  budgetId,
                ).replace(':listId', itemId)
              }
            />

            <RecentHomeCard
              recent={dashboard?.recentRecipes ?? null}
              title="Recent Recipes"
              icon={restaurantOutline}
              ariaLabel="Open Recipes in a budget"
              emptyTitle="No recipes yet"
              emptyMessage="Add a recipe and your most recent ones show here."
              headerRoute={ROUTES.BUDGET_TRACKER_RECIPES}
              headerLabel="Recipes"
              buildDetailRoute={(budgetId, itemId) =>
                ROUTES.BUDGET_TRACKER_RECIPE_DETAIL.replace(
                  ':budgetId',
                  budgetId,
                ).replace(':recipeId', itemId)
              }
            />

            <HomeCard
              title="Themes"
              icon={colorPaletteOutline}
              count={themeItems?.length ?? 0}
              items={themeItems}
              emptyTitle="No themes yet"
              emptyMessage="Customize your budget's look and feel."
              onItemClick={handleThemeClick}
              onHeaderClick={handleThemesHeaderClick}
              ariaLabel="Go to Themes"
              emptyActionLabel="Create Theme"
              onEmptyAction={handleThemesHeaderClick}
            />

            <HomeCard
              title="Icon Sets"
              icon={brushOutline}
              count={iconSetItems?.length ?? 0}
              items={iconSetItems}
              emptyTitle="No icon sets yet"
              emptyMessage="Create custom icons for your categories."
              onItemClick={handleIconSetClick}
              onHeaderClick={handleIconSetsHeaderClick}
              ariaLabel="Go to Icon Sets"
              emptyActionLabel="Create Icon Set"
              onEmptyAction={handleIconSetsHeaderClick}
            />

            <HomeCard
              title="Notifications"
              icon={notificationsOutline}
              count={notifications?.length ?? 0}
              items={notificationItems}
              emptyTitle="All caught up!"
              emptyMessage="New notifications will appear here."
              onItemClick={handleNotificationClick}
              onHeaderClick={handleNotificationsHeaderClick}
              ariaLabel="Go to Notifications"
              errorTitle={NOTIFICATION_LOAD_ERROR_TITLE}
              errorMessage={notificationLoadErrorMessage}
              onRetry={
                notificationLoadErrorMessage ? refreshNotifications : undefined
              }
            />
          </div>
        </div>
      </IonContent>

      <BudgetClickSettingsModal
        isOpen={isBudgetSettingsOpen}
        onClose={() => setIsBudgetSettingsOpen(false)}
        onDestinationChange={setBudgetClickDestination}
        currentDestination={budgetClickDestination}
      />
    </IonPage>
  );
};

export default HomePage;
