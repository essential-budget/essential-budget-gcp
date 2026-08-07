import {
  cartOutline,
  receiptOutline,
  restaurantOutline,
  timeOutline,
} from 'ionicons/icons';
import { ROUTES } from '@/core/features/app/Routes';

/**
 * The budget-scoped features that live behind the "More" tab (shopping-list +
 * recipes plan, section 11). Single source of truth so the full More page and
 * the desktop "More" popover (TabsContainer) render the same set of entries.
 *
 * The set depends on the budget's workflow mode (receipt plan 2026-08-06, D3):
 * - Classic budgets: Receipts, Shopping Lists, Recipes (Receipts has no tab of
 *   its own, so it lives here).
 * - Receipts-first budgets: History, Shopping Lists, Recipes (Receipts is the
 *   first bottom tab, and History gives up its tab slot to it, so History
 *   moves in here as the first item).
 */
export interface MoreMenuItem {
  id: string;
  label: string;
  /** ionicon imported value */
  icon: string;
  /** Route with the `:budgetId` placeholder still in it. */
  route: string;
}

const SHARED_ITEMS: MoreMenuItem[] = [
  {
    id: 'shopping-lists',
    label: 'Shopping Lists',
    icon: cartOutline,
    route: ROUTES.BUDGET_TRACKER_SHOPPING_LISTS,
  },
  {
    id: 'recipes',
    label: 'Recipes',
    icon: restaurantOutline,
    route: ROUTES.BUDGET_TRACKER_RECIPES,
  },
];

const RECEIPTS_ITEM: MoreMenuItem = {
  id: 'receipts',
  label: 'Receipts',
  icon: receiptOutline,
  route: ROUTES.BUDGET_TRACKER_RECEIPTS,
};

const HISTORY_ITEM: MoreMenuItem = {
  id: 'history',
  label: 'History',
  icon: timeOutline,
  route: ROUTES.BUDGET_TRACKER_HISTORY,
};

/** The More menu entries for a budget's workflow mode (see above). */
export function moreMenuItemsForMode(receiptsFirst: boolean): MoreMenuItem[] {
  return receiptsFirst
    ? [HISTORY_ITEM, ...SHARED_ITEMS]
    : [RECEIPTS_ITEM, ...SHARED_ITEMS];
}
