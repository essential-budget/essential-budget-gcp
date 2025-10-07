import { User } from '@my-eb-app/shared/types/budget-tracker';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { PREMIUM_FEATURES, FEATURE_IDS, type FeatureId } from '@my-eb-app/shared';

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
  PREMIUM_FEATURES.forEach((feature) => {
    features[feature.id] = {
      id: feature.id,
      name: feature.name,
      description: feature.description,
      isPremium: feature.isPremium,
    };
  });

  // Add non-premium features that aren't in the shared library
  features[FEATURE_IDS.PLANNER] = {
    id: FEATURE_IDS.PLANNER,
    name: 'Budget Planner',
    description: 'Plan your budget and track upcoming expenses',
    isPremium: false,
  };

  features[FEATURE_IDS.DASHBOARD] = {
    id: FEATURE_IDS.DASHBOARD,
    name: 'Dashboard',
    description: 'Overview of your budget status',
    isPremium: false,
  };

  return features;
};

// Create the FEATURES object with proper TypeScript typing
export const FEATURES = buildFeaturesFromShared() as {
  readonly [FEATURE_IDS.AI_AUTOMATION]: Feature;
  readonly [FEATURE_IDS.TRANSACTION_HISTORY]: Feature;
  readonly [FEATURE_IDS.CHARTS]: Feature;
  readonly [FEATURE_IDS.RECEIPT_SCANNING]: Feature;
  readonly [FEATURE_IDS.PRICE_INTELLIGENCE]: Feature;
  readonly [FEATURE_IDS.PLANNER]: Feature;
  readonly [FEATURE_IDS.DASHBOARD]: Feature;
};

export type { FeatureId };

export class FeatureGates {
  constructor(_user?: User | null) {
    // User parameter kept for backwards compatibility but not used
    // Subscription status is now checked via subscription service
  }

  setUser(_user: User | null): void {
    // User parameter kept for backwards compatibility but not used
    // Subscription status is now checked via subscription service
  }

  isPremium(): boolean {
    // Check subscription service for real-time status
    const subscriptionStatus = subscriptionService.getCurrentStatus();
    if (subscriptionStatus) {
      return subscriptionStatus.tier === 'premium';
    }

    // No subscription found
    return false;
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
      (feature) => feature.isPremium && !this.isPremium(),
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
  checkFreeTierLimits(
    resourceType: 'budgets' | 'transactions',
    count: number,
  ): {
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
