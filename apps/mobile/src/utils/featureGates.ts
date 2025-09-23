import { User } from '@/features/budget-tracker/types';
import { subscriptionService } from '@/features/subscription/services/SubscriptionService';
import { PREMIUM_FEATURES } from '@my-eb-app/shared';

export interface Feature {
  id: string;
  name: string;
  description: string;
  isPremium: boolean;
}

// Build FEATURES object dynamically from shared PREMIUM_FEATURES
const buildFeaturesFromShared = (): Record<string, Feature> => {
  const features: Record<string, Feature> = {};

  // Add premium features from shared library using id as the key
  PREMIUM_FEATURES.forEach(feature => {
    features[feature.id] = {
      id: feature.id,
      name: feature.name,
      description: feature.description,
      isPremium: feature.isPremium,
    };
  });

  // Add non-premium features that aren't in the shared library
  features.PLANNER = {
    id: 'planner',
    name: 'Budget Planner',
    description: 'Plan your budget and track upcoming expenses',
    isPremium: false,
  };

  features.DASHBOARD = {
    id: 'dashboard',
    name: 'Dashboard',
    description: 'Overview of your budget status',
    isPremium: false,
  };

  return features;
};

// Create the FEATURES object with proper TypeScript typing
export const FEATURES = buildFeaturesFromShared() as {
  readonly AI_CHAT: Feature;
  readonly HISTORY: Feature;
  readonly CHARTS: Feature;
  readonly EXPORT: Feature;
  readonly RECEIPT_SCANNING: Feature;
  readonly PRICE_INTELLIGENCE: Feature;
  readonly UNLIMITED_BUDGETS: Feature;
  readonly PLANNER: Feature;
  readonly DASHBOARD: Feature;
};

export type FeatureId = keyof typeof FEATURES;

export class FeatureGates {
  private user: User | null = null;

  constructor(user?: User | null) {
    this.user = user || null;
  }

  setUser(user: User | null): void {
    this.user = user;
  }

  isPremium(): boolean {
    // Check subscription service first for real-time status
    const subscriptionStatus = subscriptionService.getCurrentStatus();
    if (subscriptionStatus) {
      return subscriptionStatus.tier === 'premium';
    }
    
    // Fallback to user object
    return this.user?.subscription?.status === 'premium';
  }

  hasAccess(featureId: FeatureId): boolean {
    const feature = FEATURES[featureId];
    if (!feature) return false;
    
    // Free features are always accessible
    if (!feature.isPremium) return true;
    
    // Premium features require premium subscription
    return this.isPremium();
  }

  getFeatureStatus(featureId: FeatureId): {
    hasAccess: boolean;
    feature: Feature;
    requiresUpgrade: boolean;
  } {
    const feature = FEATURES[featureId];
    const hasAccess = this.hasAccess(featureId);
    
    return {
      hasAccess,
      feature,
      requiresUpgrade: feature.isPremium && !hasAccess,
    };
  }

  getLockedFeatures(): Feature[] {
    return Object.values(FEATURES).filter(
      (feature) => feature.isPremium && !this.isPremium()
    );
  }

  getAvailableFeatures(): Feature[] {
    if (this.isPremium()) {
      return Object.values(FEATURES);
    }
    
    return Object.values(FEATURES).filter((feature) => !feature.isPremium);
  }

  // Helper method to get feature label with premium tag
  getFeatureLabel(featureId: FeatureId, showPremiumTag = true): string {
    const feature = FEATURES[featureId];
    if (!feature) return '';
    
    const label = feature.name;
    
    if (showPremiumTag && feature.isPremium && !this.isPremium()) {
      return `${label} (Premium)`;
    }
    
    return label;
  }

  // Check if user has reached free tier limits
  checkFreeTierLimits(resourceType: 'budgets' | 'transactions', count: number): {
    withinLimit: boolean;
    limit: number;
    requiresUpgrade: boolean;
  } {
    const limits = {
      budgets: this.isPremium() ? Infinity : 3,
      transactions: this.isPremium() ? Infinity : 100,
    };
    
    const limit = limits[resourceType];
    const withinLimit = count < limit;
    
    return {
      withinLimit,
      limit,
      requiresUpgrade: !withinLimit && !this.isPremium(),
    };
  }
}

// Export singleton instance
export const featureGates = new FeatureGates();