export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  // App Pages
  BUDGET_TRACKER: '/tracker',
  BUDGET_TRACKER_BUDGETS: '/tracker/budgets',
  BUDGET_TRACKER_PUBLIC_BUDGET: '/budgets/:budgetId/public',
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
  BUDGET_TRACKER_REPORTS: '/tracker/budget/:budgetId/reports',
  BUDGET_TRACKER_REPORTS_CHART:
    '/tracker/budget/:budgetId/reports/charts/:chartName',
  BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS:
    '/tracker/budget/:budgetId/reports/subscriptions',
  BUDGET_TRACKER_OFFERS: '/tracker/budget/:budgetId/offers',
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
  // Receipt Scanner (ON HOLD)
  // RECEIPT_SCANNER: '/receipt-scanner',
  // RECEIPT_DETAILS: '/receipt/:id',
  // RECEIPT_LIST: '/receipts',
  // Price Intelligence / Shopping Lists (ON HOLD)
  // PRICE_INSIGHTS: '/price-insights',
  // GROCERY_LIST: '/grocery-list',
  // User Pages
  USER: '/user',
  USER_ACCOUNT: '/user/account',
  USER_BILLING: '/user/billing',
  USER_PROFILE: '/user/profile',
  USER_SETTINGS: '/user/settings',
  USER_NOTIFICATIONS: '/user/notifications',
};
