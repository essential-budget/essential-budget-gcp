import { User } from '@/features/budget-tracker/types';
import { subscriptionService } from '@/features/subscription/services/SubscriptionService';

export interface Feature {
  id: string;
  name: string;
  description: string;
  isPremium: boolean;
}

export const FEATURES = {
  AI_CHAT: {
    id: 'ai_chat',
    name: 'AI Assistant',
    description: 'Get personalized budget insights and recommendations',
    isPremium: true,
  },
  HISTORY: {
    id: 'history',
    name: 'History',
    description: 'View and analyze your spending history',
    isPremium: true,
  },
  CHARTS: {
    id: 'charts',
    name: 'Charts & Analytics',
    description: 'Visualize your budget with advanced charts',
    isPremium: true,
  },
  EXPORT: {
    id: 'export',
    name: 'Export Data',
    description: 'Export your budget data to CSV or PDF',
    isPremium: true,
  },
  RECEIPT_SCANNING: {
    id: 'receipt_scanning',
    name: 'Receipt Scanning',
    description: 'Scan and track receipts automatically',
    isPremium: true,
  },
  PRICE_INTELLIGENCE: {
    id: 'price_intelligence',
    name: 'Price Intelligence',
    description: 'Get smart shopping recommendations',
    isPremium: true,
  },
  UNLIMITED_BUDGETS: {
    id: 'unlimited_budgets',
    name: 'Unlimited Budgets',
    description: 'Create unlimited budgets',
    isPremium: true,
  },
  PLANNER: {
    id: 'planner',
    name: 'Budget Planner',
    description: 'Plan your budget and track upcoming expenses',
    isPremium: false,
  },
  DASHBOARD: {
    id: 'dashboard',
    name: 'Dashboard',
    description: 'Overview of your budget status',
    isPremium: false,
  },
} as const;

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