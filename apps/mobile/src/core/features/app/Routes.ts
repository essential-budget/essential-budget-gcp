export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  // App Pages
  BUDGET_TRACKER: '/tracker',
  BUDGET_TRACKER_BUDGETS: '/tracker/budgets',
  BUDGET_TRACKER_PUBLIC_BUDGET: '/budgets/:budgetId/public',
  // Public, unauthenticated view of a published list/recipe snapshot by slug (D8).
  PUBLISHED_VIEW: '/published/:slug',
  BUDGET_TRACKER_ONBOARDING_AI: '/tracker/onboarding/ai',
  BUDGET_TRACKER_TABS: '/tracker/budget/:budgetId',
  BUDGET_TRACKER_SETUP: '/tracker/budget/:budgetId/setup',
  BUDGET_TRACKER_ACCOUNTS: '/tracker/budget/:budgetId/setup/accounts',
  BUDGET_TRACKER_CATEGORIES: '/tracker/budget/:budgetId/setup/categories',
  BUDGET_TRACKER_ITEMS: '/tracker/budget/:budgetId/setup/items',
  BUDGET_TRACKER_PLANNER: '/tracker/budget/:budgetId/planner',
  BUDGET_TRACKER_PLANNER_VIEW: '/tracker/budget/:budgetId/planner/:viewMode',
  BUDGET_TRACKER_MORE: '/tracker/budget/:budgetId/more',
  BUDGET_TRACKER_HISTORY: '/tracker/budget/:budgetId/history',
  BUDGET_TRACKER_RECEIPTS: '/tracker/budget/:budgetId/receipts',
  BUDGET_TRACKER_RECEIPT_DETAIL:
    '/tracker/budget/:budgetId/receipts/:receiptId',
  BUDGET_TRACKER_SHOPPING_LISTS: '/tracker/budget/:budgetId/shopping-lists',
  BUDGET_TRACKER_SHOPPING_LIST_DETAIL:
    '/tracker/budget/:budgetId/shopping-lists/:listId',
  BUDGET_TRACKER_RECIPES: '/tracker/budget/:budgetId/recipes',
  BUDGET_TRACKER_RECIPE_DETAIL: '/tracker/budget/:budgetId/recipes/:recipeId',
  BUDGET_TRACKER_REPORTS: '/tracker/budget/:budgetId/reports',
  BUDGET_TRACKER_REPORTS_CHART:
    '/tracker/budget/:budgetId/reports/charts/:chartName',
  BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS:
    '/tracker/budget/:budgetId/reports/subscriptions',
  ABOUT: '/about',
  // Theming
  THEMES: '/themes',
  THEMES_COMMUNITY: '/themes/community',
  ICON_SETS: '/icon-sets',
  ICON_SETS_COMMUNITY: '/icon-sets/community',
  ICON_SET_DETAIL: '/icon-sets/:iconSetId',
  DISCOVER: '/discover',
  // Public Profiles
  PROFILE: '/profiles/:username',
  PROFILE_BUDGETS: '/profiles/:username/budgets',
  PROFILE_THEMES: '/profiles/:username/themes',
  PROFILE_ICON_SETS: '/profiles/:username/icon-sets',
  PROFILE_LISTS: '/profiles/:username/lists',
  // User Pages
  USER: '/user',
  USER_BILLING: '/user/billing',
  USER_PROFILE: '/user/profile',
  USER_SETTINGS: '/user/settings',
  USER_NOTIFICATIONS: '/user/notifications',
  // Support & Feedback (A2): the caller's own messages and one conversation.
  // Both sit behind the `support` beta flag (SupportRouteGate).
  USER_SUPPORT: '/user/support',
  USER_SUPPORT_TICKET: '/user/support/:ticketId',
};

/** The thread route for one ticket, with its id filled in. */
export function supportTicketPath(ticketId: string): string {
  return `${ROUTES.USER_SUPPORT}/${encodeURIComponent(ticketId)}`;
}

/**
 * The two share-link routes render for signed-out visitors: a published
 * list/recipe snapshot is world-readable by design (its API is mounted before
 * auth), and the public-budget preview carries its own Sign In Required state.
 * The global signed-out redirect must leave both alone or the designed
 * signed-out surfaces can never render.
 */
export function isPublicSharePath(pathname: string): boolean {
  return (
    /^\/published\/[^/]+\/?$/.test(pathname) ||
    /^\/budgets\/[^/]+\/public\/?$/.test(pathname)
  );
}
