/**
 * Price Intelligence Types
 * Privacy-first price tracking and optimization
 */

export interface PrivacySettings {
  shareAnonymousData: boolean;
  shareItemPrices: boolean;
  shareMerchantData: boolean;
  shareLocationData: boolean;
  shareGeographicArea: 'none' | 'state' | 'city' | 'zipcode';
  excludedMerchants: string[];
  excludedCategories: string[];
  excludedProducts: string[];
  shareDataOlderThan: number;
  privacyVersion: string;
  consentDate?: Date;
  lastModified: Date;
}

export interface AnonymizedReceiptData {
  id: string;
  productData: AnonymizedItem[];
  location?: AnonymizedLocation;
  merchant?: string | null;
  scannedDate: Date;
  confidenceScore?: number;
  dataQualityScore?: number;
}

export interface AnonymizedItem {
  productNormalized: string;
  brand?: string | null;
  category?: string;
  price: number;
  unitPrice?: number;
  quantity: number;
  unitType?: string;
}

export interface AnonymizedLocation {
  state?: string;
  city?: string;
  zipPrefix?: string;
  country?: string;
}

export interface PriceData {
  productNormalized: string;
  avgPrice: number;
  medianPrice: number;
  minPrice: number;
  maxPrice: number;
  priceCount: number;
  lastUpdated: Date;
  trend?: 'up' | 'down' | 'stable';
  trendPercentage?: number;
}

export interface PurchasePattern {
  productNormalized: string;
  averageFrequencyDays: number;
  lastPurchased: Date;
  daysSinceLastPurchase: number;
  purchaseProbability: number;
  typicalQuantity: number;
  preferredBrand?: string;
  preferredStore?: string;
  seasonalPattern?: SeasonalPattern;
  suggestionReason?: string;
}

export interface SeasonalPattern {
  peakMonths: number[];
  offMonths: number[];
  holidayCorrelation?: string[];
}

export interface GroceryList {
  id: string;
  name: string;
  items: GroceryItem[];
  suggestions?: SuggestedItem[];
  optimizationSettings: OptimizationSettings;
  estimatedSavings: number;
  createdAt: Date;
  lastOptimized?: Date;
  generationMethod: 'manual' | 'auto' | 'ai-assisted';
  generationTime?: string;
  timeSaved?: string;
}

export interface GroceryItem {
  id: string;
  productName: string;
  productNormalized: string;
  quantity: number;
  unit?: string;
  brand?: string;
  addedBy: 'manual' | 'auto' | 'suggested';
  reason?: string;
  confidence?: number;
  // Money fields are integer cents (minor units), per the CLAUDE.md money rule.
  userHistoricalPrice?: number;
  communityAvgPrice?: number;
  currentBestPrice?: number;
  recommendedStore?: string;
  potentialSavings?: number;
  alternativeProducts?: AlternativeProduct[];
  priceTrend?: 'up' | 'down' | 'stable';
  checked?: boolean;
}

export interface SuggestedItem {
  product: string;
  reason: string;
  confidence: number;
  /** Integer cents (minor units). */
  lastPrice?: number;
  typicalQuantity?: number;
  preferredBrand?: string;
  urgency: number;
  lastPurchased?: Date;
  daysSinceLastPurchase?: number;
  averageFrequency?: number;
}

export interface AlternativeProduct {
  productName: string;
  brand?: string;
  /** Integer cents (minor units). */
  price: number;
  savingsPercent: number;
  popularity?: number;
  recommended?: boolean;
}

export interface OptimizationSettings {
  optimizeFor: 'price' | 'time' | 'balanced';
  maxStores: number;
  maxDistance: number;
  includeAlternatives: boolean;
  useCommunityData: boolean;
  priceDataTimeframe: '1day' | '1week' | '1month';
}

export interface OptimizedRoute {
  stores: StoreVisit[];
  /** Integer cents (minor units). */
  totalCost: number;
  /** Integer cents (minor units). */
  totalSavings: number;
  totalDistance: number;
  totalTime: number;
  savingsPercent: number;
}

export interface StoreVisit {
  store: Store;
  items: GroceryItem[];
  /** Integer cents (minor units). */
  subtotal: number;
  distance: number;
  estimatedTime: number;
  order?: number;
}

export interface Store {
  id: string;
  name: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  priceLevel?: 'low' | 'medium' | 'high';
  lastUpdated?: Date;
}

export interface PriceAlert {
  id: string;
  productNormalized: string;
  targetPrice?: number;
  alertType: 'price_drop' | 'lowest_price' | 'back_in_stock';
  triggered?: boolean;
  triggeredAt?: Date;
  createdAt: Date;
}

export interface CommunityPriceStats {
  productNormalized: string;
  state: string;
  city?: string;
  week: Date;
  avgPrice: number;
  medianPrice: number;
  minPrice: number;
  maxPrice: number;
  sampleCount: number;
  standardDeviation: number;
}

export interface DataContribution {
  userId: string;
  contributionCount: number;
  lastContribution: Date;
  qualityScore: number;
  trustLevel: 'new' | 'regular' | 'trusted';
}

export interface ValidationResult {
  passed: boolean;
  violations: SecurityViolation[];
}

export interface SecurityViolation {
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  message: string;
  table?: string;
  columns?: string[];
}

export interface SubscriptionROI {
  monthlySubscriptionCost: number;
  estimatedMonthlySavings: number;
  netBenefit: number;
  roi: number;
  breakEvenShoppingTrips: number;
  projectedAnnualSavings: number;
  savingsBreakdown: {
    fromTimeSaved: number;
    fromPriceOptimization: number;
    fromNotForgetting: number;
    fromPriceAlerts: number;
    fromSubstitutions: number;
  };
  recommendations?: string[];
}
