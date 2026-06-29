import { cartOutline, receiptOutline, restaurantOutline } from 'ionicons/icons';
import { ROUTES } from '@/core/features/app/Routes';

/**
 * The budget-scoped features that live behind the "More" tab (shopping-list +
 * recipes plan, section 11). Single source of truth so the full More page and
 * the desktop "More" popover (TabsContainer) render the same set of entries.
 */
export interface MoreMenuItem {
  id: string;
  label: string;
  /** ionicon imported value */
  icon: string;
  /** Route with the `:budgetId` placeholder still in it. */
  route: string;
}

export const MORE_MENU_ITEMS: MoreMenuItem[] = [
  {
    id: 'receipts',
    label: 'Receipts',
    icon: receiptOutline,
    route: ROUTES.BUDGET_TRACKER_RECEIPTS,
  },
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
