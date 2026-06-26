import React, { useState, useEffect, useMemo, useRef } from 'react';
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
import type {
  ThemeListItem,
  IconSetListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import OfflineMessage from '@/core/components/OfflineMessage';
import { useOnlineStatus } from '@/core/hooks/useOnlineStatus';
import { ROUTES } from '@/core/features/app/Routes';
import { useNotifications } from '@/core/features/notifications/contexts/NotificationContext';
import { getNotificationTitle } from '@/core/features/notifications/components/NotificationItem';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import HomeCard, { HomeCardItem } from '../components/HomeCard';
import { receiptApiService } from '@/features/receipts/services/ReceiptApiService';
import { shoppingListApiService } from '@/features/shopping/services/ShoppingListApiService';
import { recipeApiService } from '@/features/recipes/services/RecipeApiService';
import {
  flattenRecent,
  splitRecentId,
  recencyOf,
  RECENT_LIMIT,
} from '../utils/recentItems';
import { SelectionModal } from '@/core/components/SelectionModal';
import BudgetClickSettingsModal from '../components/BudgetClickSettingsModal';
import { StorageUtils } from '@/core/utils/StorageUtils';
import './HomePage.scss';

const HomePage: React.FC = () => {
  const history = useHistory();
  const { budgets } = useApp();
  const isOnline = useOnlineStatus();
  const { notifications } = useNotifications();
  const [themes, setThemes] = useState<ThemeListItem[] | null>(null);
  const [iconSets, setIconSets] = useState<IconSetListItem[] | null>(null);
  const [recentReceipts, setRecentReceipts] = useState<HomeCardItem[] | null>(
    null,
  );
  const [recentLists, setRecentLists] = useState<HomeCardItem[] | null>(null);
  const [recentRecipes, setRecentRecipes] = useState<HomeCardItem[] | null>(
    null,
  );
  // The "open in a budget" menu for the recent grids: which feature's menu is
  // showing. The user picks a budget (sorted A-Z) to open that feature for it.
  const [budgetMenu, setBudgetMenu] = useState<{
    route: string;
    label: string;
  } | null>(null);
  const [isBudgetSettingsOpen, setIsBudgetSettingsOpen] = useState(false);
  const [budgetClickDestination, setBudgetClickDestination] =
    useState('planner');
  const themeLoadStartedRef = useRef(false);
  const iconSetLoadStartedRef = useRef(false);

  // Subscribe to themes observable and fetch when cache is empty.
  // Defer the initial fetch so HomePage does not add more pressure to the
  // first-load burst that already includes auth- and route-entry requests.
  useEffect(() => {
    const themeApi = ThemeApiService.getInstance();
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;

    const subscription = themeApi.themes$.subscribe((cachedThemes) => {
      if (cachedThemes === null) {
        if (themeLoadStartedRef.current) return;
        themeLoadStartedRef.current = true;

        const loadThemes = () => {
          if (cancelled) return;
          themeApi
            .list()
            .then((response) => {
              if (cancelled) return;
              // Filter out published themes (they appear in Community tab)
              setThemes(response.themes.filter((theme) => !theme.pub));
            })
            .catch((err) => {
              if (cancelled) return;
              console.error('Error fetching themes:', err);
              setThemes([]);
            });
        };

        if ('requestIdleCallback' in window) {
          idleId = window.requestIdleCallback(loadThemes, { timeout: 2500 });
          return;
        }

        timeoutId = setTimeout(loadThemes, 1500);
      } else {
        // Use cached data (filtered for non-published)
        setThemes(cachedThemes.filter((theme) => !theme.pub));
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      if (idleId !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  // Subscribe to icon sets observable and fetch when cache is empty.
  // This is also deferred to avoid adding another non-critical request to
  // the first-load burst.
  useEffect(() => {
    const iconSetApi = IconSetApiService.getInstance();
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;

    const subscription = iconSetApi.iconSets$.subscribe((cachedIconSets) => {
      if (cachedIconSets === null) {
        if (iconSetLoadStartedRef.current) return;
        iconSetLoadStartedRef.current = true;

        const loadIconSets = () => {
          if (cancelled) return;
          iconSetApi
            .list()
            .then((response) => {
              if (cancelled) return;
              // Filter out published icon sets (they appear in Community tab)
              setIconSets(response.iconSets.filter((iconSet) => !iconSet.pub));
            })
            .catch((err) => {
              if (cancelled) return;
              console.error('Error fetching icon sets:', err);
              setIconSets([]);
            });
        };

        if ('requestIdleCallback' in window) {
          idleId = window.requestIdleCallback(loadIconSets, { timeout: 2500 });
          return;
        }

        timeoutId = setTimeout(loadIconSets, 1500);
      } else {
        // Use cached data (filtered for non-published)
        setIconSets(cachedIconSets.filter((iconSet) => !iconSet.pub));
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
      if (idleId !== null && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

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
    if (!themes) return null;
    return themes.map((t) => ({ id: t.id, label: t.nm }));
  }, [themes]);

  const iconSetItems: HomeCardItem[] | null = useMemo(() => {
    if (!iconSets) return null;
    return iconSets.map((i) => ({ id: i.id, label: i.nm }));
  }, [iconSets]);

  const notificationItems: HomeCardItem[] | null = useMemo(() => {
    // Show loading state while initially loading (notifications is null)
    if (notifications === null) return null;
    return notifications.map((n) => ({
      id: n.id,
      label: getNotificationTitle(n),
    }));
  }, [notifications]);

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

  // Most-recent receipts / shopping lists / recipes flattened across all budgets
  // (10 each). One fetch per budget per feature, run once budgets load; a failed
  // budget degrades to an empty list rather than blocking the others.
  const budgetIdsKey = (budgets ?? []).map((b) => b.id).join(',');
  useEffect(() => {
    if (!budgets) return;
    if (budgets.length === 0) {
      setRecentReceipts([]);
      setRecentLists([]);
      setRecentRecipes([]);
      return;
    }
    let cancelled = false;
    const byBudget = <T,>(fn: (budgetId: string) => Promise<T[]>) =>
      Promise.all(
        budgets.map((b) =>
          fn(b.id)
            .then((items) => ({ budgetId: b.id, items }))
            .catch(() => ({ budgetId: b.id, items: [] as T[] })),
        ),
      );
    void (async () => {
      const [receipts, lists, recipes] = await Promise.all([
        byBudget((id) =>
          receiptApiService
            .queryList(id, {}, RECENT_LIMIT, 0)
            .then((r) => r.receipts),
        ),
        byBudget((id) => shoppingListApiService.getLists(id)),
        byBudget((id) => recipeApiService.getRecipes(id)),
      ]);
      if (cancelled) return;
      setRecentReceipts(
        flattenRecent(receipts, (r) => ({
          id: r.id,
          label: r.mer ?? r.merN ?? 'Receipt',
          recency: recencyOf(r.upd),
        })),
      );
      setRecentLists(
        flattenRecent(lists, (l) => ({
          id: l.id,
          label: l.nm,
          recency: recencyOf(l.upd),
        })),
      );
      setRecentRecipes(
        flattenRecent(recipes, (r) => ({
          id: r.id,
          label: r.title,
          recency: recencyOf(r.upd),
        })),
      );
    })();
    return () => {
      cancelled = true;
    };
    // Re-fetches only when the set of budgets changes.
  }, [budgetIdsKey]);

  const handleReceiptItemClick = (item: HomeCardItem) => {
    const { budgetId, itemId } = splitRecentId(item.id);
    history.push(
      ROUTES.BUDGET_TRACKER_RECEIPT_DETAIL.replace(
        ':budgetId',
        budgetId,
      ).replace(':receiptId', itemId),
    );
  };
  const handleListItemClick = (item: HomeCardItem) => {
    const { budgetId, itemId } = splitRecentId(item.id);
    history.push(
      ROUTES.BUDGET_TRACKER_SHOPPING_LIST_DETAIL.replace(
        ':budgetId',
        budgetId,
      ).replace(':listId', itemId),
    );
  };
  const handleRecipeItemClick = (item: HomeCardItem) => {
    const { budgetId, itemId } = splitRecentId(item.id);
    history.push(
      ROUTES.BUDGET_TRACKER_RECIPE_DETAIL.replace(
        ':budgetId',
        budgetId,
      ).replace(':recipeId', itemId),
    );
  };

  if (!budgets) {
    return (
      <IonPage>
        <AppHeader contextName="Dashboard" />
        <IonContent>
          {!isOnline ? (
            <OfflineMessage onRetry={() => window.location.reload()} />
          ) : (
            <DelayedSpinner delay={500} />
          )}
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader contextName="Dashboard" />
      <IonContent scrollY={true}>
        <div className="home-page">
          <div className="home-cards-grid">
            <HomeCard
              title="Budgets"
              icon={calculatorOutline}
              count={budgets.length}
              items={budgetItems}
              emptyTitle="No budgets yet"
              emptyMessage="Create a budget to start tracking your finances."
              onItemClick={handleBudgetClick}
              onHeaderClick={handleBudgetsHeaderClick}
              ariaLabel="Go to Budgets"
              onSettingsClick={handleBudgetSettingsClick}
              emptyActionLabel="Create Budget"
              onEmptyAction={handleBudgetsHeaderClick}
            />

            <HomeCard
              title="Recent Receipts"
              icon={receiptOutline}
              count={recentReceipts?.length ?? 0}
              items={recentReceipts}
              emptyTitle="No receipts yet"
              emptyMessage="Scan a receipt and your most recent ones show here."
              onItemClick={handleReceiptItemClick}
              onHeaderClick={() =>
                setBudgetMenu({
                  route: ROUTES.BUDGET_TRACKER_RECEIPTS,
                  label: 'Receipts',
                })
              }
              ariaLabel="Open Receipts in a budget"
            />

            <HomeCard
              title="Recent Shopping Lists"
              icon={cartOutline}
              count={recentLists?.length ?? 0}
              items={recentLists}
              emptyTitle="No shopping lists yet"
              emptyMessage="Create a list and your most recent ones show here."
              onItemClick={handleListItemClick}
              onHeaderClick={() =>
                setBudgetMenu({
                  route: ROUTES.BUDGET_TRACKER_SHOPPING_LISTS,
                  label: 'Shopping Lists',
                })
              }
              ariaLabel="Open Shopping Lists in a budget"
            />

            <HomeCard
              title="Recent Recipes"
              icon={restaurantOutline}
              count={recentRecipes?.length ?? 0}
              items={recentRecipes}
              emptyTitle="No recipes yet"
              emptyMessage="Add a recipe and your most recent ones show here."
              onItemClick={handleRecipeItemClick}
              onHeaderClick={() =>
                setBudgetMenu({
                  route: ROUTES.BUDGET_TRACKER_RECIPES,
                  label: 'Recipes',
                })
              }
              ariaLabel="Open Recipes in a budget"
            />

            <HomeCard
              title="Themes"
              icon={colorPaletteOutline}
              count={themes?.length ?? 0}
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
              count={iconSets?.length ?? 0}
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

      <SelectionModal
        isOpen={budgetMenu !== null}
        onClose={() => setBudgetMenu(null)}
        title={budgetMenu ? `Open ${budgetMenu.label}` : ''}
        options={[...(budgets ?? [])]
          .sort((a, b) => a.nm.localeCompare(b.nm))
          .map((b) => ({ id: b.id, label: b.nm }))}
        onSelect={(id) => {
          if (budgetMenu) {
            history.push(budgetMenu.route.replace(':budgetId', id));
          }
          setBudgetMenu(null);
        }}
      />
    </IonPage>
  );
};

export default HomePage;
