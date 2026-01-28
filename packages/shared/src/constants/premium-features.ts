export interface PremiumFeature {
  id: string;
  name: string;
  title: string; // Alias for backward compatibility
  description: string;
  icon: string; // Icon identifier (ionicon name or 'bot' for custom)
  isPremium: boolean;
  available?: boolean; // For runtime availability checks
}

/**
 * Feature ID constants - single source of truth for all feature identifiers
 */
export const FEATURE_IDS = {
  AI_AUTOMATION: 'AI_AUTOMATION',
  AI_THEME_GENERATION: 'AI_THEME_GENERATION',
  BANK_LINKING: 'BANK_LINKING',
  PUBLIC_BUDGETS: 'PUBLIC_BUDGETS',
  BUDGET_SHARING: 'BUDGET_SHARING',
  INCREASED_LIMITS: 'INCREASED_LIMITS',
  // RECEIPT_SCANNING: 'RECEIPT_SCANNING',
  // PRICE_INTELLIGENCE: 'PRICE_INTELLIGENCE',
  // PLANNER: 'PLANNER', // Not a premium feature - always available
  // DASHBOARD: 'DASHBOARD',
} as const;

export type FeatureId = (typeof FEATURE_IDS)[keyof typeof FEATURE_IDS];

/**
 * Budget sharing limits - single source of truth
 */
export const BUDGET_SHARING_LIMITS = {
  /** Maximum number of users a budget can be shared with (excluding owner) */
  MAX_SHARED_USERS: 5,
} as const;

/**
 * Resource limits - single source of truth for budget creation and per-budget resource caps
 */
export const RESOURCE_LIMITS = {
  BUDGETS_PER_MONTH_FREE: 3,
  BUDGETS_PER_MONTH_PREMIUM: 10,
  ACCOUNTS_PER_BUDGET: 250,
  CATEGORIES_PER_BUDGET: 250,
  ITEMS_PER_BUDGET: 250,
} as const;

/**
 * Single source of truth for all premium features in the Essential Budget app.
 * This list is used across web, mobile, and backend to ensure consistency.
 *
 * Icon names map to ionicons in the frontend:
 * - 'eb-pig' renders the app mascot SVG (/eb-pig.svg)
 * - 'landmark' is a custom icon (Lucide Landmark component)
 * - Others map to ionicons (e.g., 'time-outline' -> timeOutline)
 */
export const PREMIUM_FEATURES: PremiumFeature[] = [
  {
    id: FEATURE_IDS.BUDGET_SHARING,
    name: 'Budget Sharing',
    title: 'Budget Sharing',
    description: `Share budgets with up to ${BUDGET_SHARING_LIMITS.MAX_SHARED_USERS} people for collaborative budget management`,
    icon: 'people-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.AI_AUTOMATION,
    name: 'Integrated AI Budget Creation and Reconciliation',
    title: 'Integrated AI Budget Creation and Reconciliation',
    description:
      'Use integrated AI to automatically create a complete budget and match transactions to events',
    icon: 'eb-pig', // App mascot SVG
    isPremium: true,
  },
  {
    id: FEATURE_IDS.BANK_LINKING,
    name: 'Bank Account Linking (Coming Soon)',
    title: 'Bank Account Linking (Coming Soon)',
    description:
      'Connect your bank accounts to automatically import transactions and keep your budget in sync',
    icon: 'landmark', // Custom icon (Lucide Landmark component)
    isPremium: true,
  },
  {
    id: FEATURE_IDS.AI_THEME_GENERATION,
    name: 'AI Theme Generation',
    title: 'AI Theme Generation',
    description:
      'Generate custom Themes with AI to personalize your budget experience',
    icon: 'color-palette-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.PUBLIC_BUDGETS,
    name: 'Community Publishing',
    title: 'Community Publishing',
    description:
      'Publish Themes and public budgets to the community. Public budgets are perfect for sharing templates or educational models (linked bank data cannot be used).',
    icon: 'globe-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.INCREASED_LIMITS,
    name: 'Increased Limits on Current and Upcoming Features',
    title: 'Increased Limits on Current and Upcoming Features',
    description:
      'Get higher limits on budgets, transactions, AI requests, and all upcoming features',
    icon: 'trending-up-outline',
    isPremium: true,
  },
  // Receipt scanning and price intelligence features are in development
  // {
  //   id: FEATURE_IDS.RECEIPT_SCANNING,
  //   name: 'Receipt Scanning',
  //   title: 'Receipt Scanning',
  //   description:
  //     'Scan receipts, track price trends, and generate optimized shopping lists',
  //   icon: 'camera',
  //   isPremium: true,
  // },
  // {
  //   id: FEATURE_IDS.PRICE_INTELLIGENCE,
  //   name: 'Price Intelligence',
  //   title: 'Price Intelligence',
  //   description: 'Get smart shopping recommendations and price tracking',
  //   icon: 'pricetag',
  //   isPremium: true,
  // },
];

/**
 * Helper to get a feature by ID
 */
export function getPremiumFeatureById(id: string): PremiumFeature | undefined {
  return PREMIUM_FEATURES.find((f) => f.id === id);
}
