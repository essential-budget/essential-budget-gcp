export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  // App Pages
  BUDGET_TRACKER: '/tracker',
  BUDGET_TRACKER_BUDGETS: '/tracker/budgets',
  BUDGET_TRACKER_ONBOARDING_AI: '/tracker/onboarding/ai',
  BUDGET_TRACKER_TABS: '/tracker/budget',
  BUDGET_TRACKER_SETUP: '/tracker/budget/setup',
  BUDGET_TRACKER_PLANNER: '/tracker/budget/planner',
  BUDGET_TRACKER_MORE: '/tracker/budget/more',
  BUDGET_TRACKER_HISTORY: '/tracker/budget/history',
  BUDGET_TRACKER_CHARTS: '/tracker/budget/charts',
  // Deprecated routes - kept for backwards compatibility during transition
  // BUDGET_TRACKER_ACCOUNTS: '/tracker/budget/accounts', // Use BUDGET_TRACKER_SETUP instead
  // BUDGET_TRACKER_CATEGORIES: '/tracker/budget/categories', // Use BUDGET_TRACKER_SETUP instead
  // BUDGET_TRACKER_ITEMS: '/tracker/budget/items', // Use BUDGET_TRACKER_SETUP instead
  ABOUT: '/about',
  // AI Features
  AI_CHAT: '/ai-chat',
  // Receipt Scanner
  RECEIPT_SCANNER: '/receipt-scanner',
  RECEIPT_DETAILS: '/receipt/:id',
  RECEIPT_LIST: '/receipts',
  // Price Intelligence
  PRICE_INSIGHTS: '/price-insights',
  GROCERY_LIST: '/grocery-list',
  // User Pages
  USER: '/user',
  USER_ACCOUNT: '/user/account',
  USER_SETTINGS: '/user/settings',
};
