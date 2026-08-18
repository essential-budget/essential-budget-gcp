import { RECEIPT_QUOTA_FREE_LIFETIME } from './receipt-quota';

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
  RECEIPT_SCANNING: 'RECEIPT_SCANNING',
  RECEIPT_BUDGET_SYNC: 'RECEIPT_BUDGET_SYNC',
  RECIPE_PHOTOS: 'RECIPE_PHOTOS',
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
  /** Photos per recipe. Enforced server-side inside the insert's transaction,
   *  under a row lock, so two concurrent uploads cannot both see room for one
   *  more. Never enforced by a client-side count. */
  IMAGES_PER_RECIPE: 10,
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
    // Names only what is actually Premium: AI budget creation
    // (`/create-with-ai`, requirePremium) and Compare Budget (the AI mode of
    // Match Transactions). Transaction matching itself is deterministic and
    // free on every plan (D-086); only pulling from a linked bank is Premium,
    // and that is Bank Account Linking's line. "Reconciliation" is banned from
    // user-facing surfaces (see the vocabulary table in
    // docs/user-documentation/CLAUDE.md): in personal finance it means
    // comparing app balance to bank balance, which is not what this does.
    name: 'AI Budget Creation and Compare Budget',
    title: 'AI Budget Creation and Compare Budget',
    description:
      'Use AI to build a complete budget from your files or bank data, and to compare your plan against your recent spending',
    icon: 'eb-pig', // App mascot SVG
    isPremium: true,
  },
  {
    id: FEATURE_IDS.BANK_LINKING,
    name: 'Bank Account Linking',
    title: 'Bank Account Linking',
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
  {
    id: FEATURE_IDS.RECEIPT_SCANNING,
    name: 'More Receipt Scanning',
    title: 'More Receipt Scanning',
    // The free allowance interpolates the enforcement dial (v2 pricing D1):
    // hardcoded copy here once promised a limit the server no longer enforced.
    description: `Keep scanning past the ${RECEIPT_QUOTA_FREE_LIFETIME} free scans included with your account. With a linked bank, every receipt also matches to the right transaction automatically. Grocery insights, price tracking, and your shareable Year in Receipts are free for everyone, and more scans make them richer.`,
    icon: 'receipt-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.RECEIPT_BUDGET_SYNC,
    name: 'Receipt-Based Budgeting',
    title: 'Receipt-Based Budgeting',
    description:
      'Build a budget from your scanned receipts, then keep it in sync with one tap as new receipts arrive. You review every change before it is applied. Scanning receipts and all receipt reports stay free for everyone.',
    icon: 'sync-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.RECIPE_PHOTOS,
    name: 'Recipe Photos',
    title: 'Recipe Photos',
    description: `Add up to ${RESOURCE_LIMITS.IMAGES_PER_RECIPE} photos to any recipe, pick the one that represents it, and keep them with the recipe when you publish it. Viewing photos is free for everyone you share or publish to.`,
    icon: 'images-outline',
    isPremium: true,
  },
];

/**
 * Helper to get a feature by ID
 */
export function getPremiumFeatureById(id: string): PremiumFeature | undefined {
  return PREMIUM_FEATURES.find((f) => f.id === id);
}
