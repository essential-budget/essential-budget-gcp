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
 * Single source of truth for all premium features in the Essential Budget app.
 * This list is used across web, mobile, and backend to ensure consistency.
 *
 * Icon names map to ionicons in the frontend:
 * - 'bot' is a custom icon (Lucide Bot component)
 * - Others map to ionicons (e.g., 'time-outline' -> timeOutline)
 */
export const PREMIUM_FEATURES: PremiumFeature[] = [
  {
    id: 'AI_CHAT',
    name: 'AI Assistant',
    title: 'AI Assistant',
    description: 'Get personalized budget insights and recommendations',
    icon: 'bot', // Custom icon (Lucide Bot component)
    isPremium: true,
  },
  {
    id: 'HISTORY',
    name: 'Transaction History',
    title: 'Transaction History',
    description: 'View and analyze all your past transactions',
    icon: 'time-outline',
    isPremium: true,
  },
  {
    id: 'CHARTS',
    name: 'Advanced Charts',
    title: 'Advanced Charts',
    description: 'Visualize your spending with detailed analytics',
    icon: 'bar-chart-outline',
    isPremium: true,
  },
  {
    id: 'RECEIPT_SCANNING',
    name: 'Receipt Scanning',
    title: 'Receipt Scanning',
    description: 'Scan receipts, track price trends, and generate optimized shopping lists',
    icon: 'camera',
    isPremium: true,
  },
  {
    id: 'EXPORT',
    name: 'Data Export',
    title: 'Export Data',
    description: 'Export your budget data to CSV or PDF',
    icon: 'download',
    isPremium: true,
  },
  {
    id: 'PRICE_INTELLIGENCE',
    name: 'Price Intelligence',
    title: 'Price Intelligence',
    description: 'Get smart shopping recommendations and price tracking',
    icon: 'pricetag',
    isPremium: true,
  },
  {
    id: 'UNLIMITED_BUDGETS',
    name: 'Unlimited Budgets',
    title: 'Unlimited Budgets',
    description: 'Create unlimited budgets',
    icon: 'wallet',
    isPremium: true,
  },
];

/**
 * Get only the core premium features typically shown in marketing/upgrade screens
 */
export const CORE_PREMIUM_FEATURES = PREMIUM_FEATURES.filter(f =>
  ['AI_CHAT', 'HISTORY', 'CHARTS', 'RECEIPT_SCANNING'].includes(f.id)
);

/**
 * Helper to get a feature by ID
 */
export function getPremiumFeatureById(id: string): PremiumFeature | undefined {
  return PREMIUM_FEATURES.find(f => f.id === id);
}