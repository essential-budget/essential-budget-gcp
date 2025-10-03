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
  TRANSACTION_HISTORY: 'TRANSACTION_HISTORY',
  CHARTS: 'CHARTS',
  RECEIPT_SCANNING: 'RECEIPT_SCANNING',
  PRICE_INTELLIGENCE: 'PRICE_INTELLIGENCE',
  PLANNER: 'PLANNER',
  DASHBOARD: 'DASHBOARD',
} as const;

export type FeatureId = typeof FEATURE_IDS[keyof typeof FEATURE_IDS];

/**
 * Single source of truth for all premium features in the Essential Budget app.
 * This list is used across web, mobile, and backend to ensure consistency.
 *
 * Icon names map to ionicons in the frontend:
 * - 'bot' is a custom icon (Lucide Bot component)
 * - Others map to ionicons (e.g., 'time-outline' -> timeOutline)
 */
export const PREMIUM_FEATURES: PremiumFeature[] = [
  {
    id: FEATURE_IDS.AI_AUTOMATION,
    name: 'AI Automation',
    title: 'AI Automation',
    description:
      'Use integrated AI to automatically create a complete budget and match transactions to events',
    icon: 'bot', // Custom icon (Lucide Bot component)
    isPremium: true,
  },
  {
    id: FEATURE_IDS.TRANSACTION_HISTORY,
    name: 'Transaction History',
    title: 'Transaction History',
    description: 'View and analyze all your past transactions',
    icon: 'time-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.CHARTS,
    name: 'Advanced Charts',
    title: 'Advanced Charts',
    description: 'Visualize your spending with detailed analytics',
    icon: 'bar-chart-outline',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.RECEIPT_SCANNING,
    name: 'Receipt Scanning',
    title: 'Receipt Scanning',
    description:
      'Scan receipts, track price trends, and generate optimized shopping lists',
    icon: 'camera',
    isPremium: true,
  },
  {
    id: FEATURE_IDS.PRICE_INTELLIGENCE,
    name: 'Price Intelligence',
    title: 'Price Intelligence',
    description: 'Get smart shopping recommendations and price tracking',
    icon: 'pricetag',
    isPremium: true,
  },
];

/**
 * Helper to get a feature by ID
 */
export function getPremiumFeatureById(id: string): PremiumFeature | undefined {
  return PREMIUM_FEATURES.find((f) => f.id === id);
}
