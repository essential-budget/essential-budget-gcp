/**
 * Price Intelligence Feature
 * Public API exports
 */

// Pages
export { PriceInsightsPage } from './pages/PriceInsightsPage';

// Components
export { DataSharingConsent } from './components/DataSharingConsent';
export { GroceryListOptimizer } from './components/GroceryListOptimizer';

// Services
export { anonymizationService } from './services/AnonymizationService';
export { priceAggregationService } from './services/PriceAggregationService';
export { optimizationService } from './services/OptimizationService';

// Types
export type {
  PrivacySettings,
  AnonymizedReceiptData,
  AnonymizedItem,
  AnonymizedLocation,
  PriceData,
  PurchasePattern,
  SeasonalPattern,
  GroceryList,
  GroceryItem,
  SuggestedItem,
  AlternativeProduct,
  OptimizationSettings,
  OptimizedRoute,
  StoreVisit,
  Store,
  PriceAlert,
  CommunityPriceStats,
  DataContribution,
  ValidationResult,
  SecurityViolation,
  SubscriptionROI
} from './types';