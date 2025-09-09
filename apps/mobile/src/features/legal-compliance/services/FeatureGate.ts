import { db as firestore } from '@/core/config/firebase-config';
import { doc, getDoc } from 'firebase/firestore';
import { rateLimiter } from './RateLimiter';
import { auditLogger, AuditAction } from './AuditLogger';

export enum PremiumFeature {
  BANK_UPLOAD = 'bank_upload',
  INTEGRATED_AI_CHAT = 'integrated_ai_chat',
  TRANSACTION_MATCHING = 'transaction_matching',
  SCHEDULE_ALIGNMENT = 'schedule_alignment',
  ADVANCED_CHARTS = 'advanced_charts',
  HISTORY_TRACKING = 'history_tracking',
  BULK_IMPORT = 'bulk_import',
  CUSTOM_CATEGORIES = 'custom_categories',
  MULTI_CURRENCY = 'multi_currency',
  API_ACCESS = 'api_access'
}

export enum FreeFeature {
  COPY_PROMPT_AI = 'copy_prompt_ai',
  BASIC_BUDGETS = 'basic_budgets',
  MANUAL_TRANSACTIONS = 'manual_transactions',
  BASIC_CATEGORIES = 'basic_categories',
  BASIC_REPORTS = 'basic_reports'
}

interface UserSubscription {
  isPremium: boolean;
  subscriptionStatus: 'active' | 'cancelled' | 'expired' | 'trial' | null;
  trialEndsAt?: number;
  subscriptionEndsAt?: number;
  features?: string[];
}

interface FeatureLimits {
  [key: string]: number;
}

class FeatureGateService {
  private readonly premiumFeatures = new Set<string>([
    PremiumFeature.BANK_UPLOAD,
    PremiumFeature.INTEGRATED_AI_CHAT,
    PremiumFeature.TRANSACTION_MATCHING,
    PremiumFeature.SCHEDULE_ALIGNMENT,
    PremiumFeature.ADVANCED_CHARTS,
    PremiumFeature.HISTORY_TRACKING,
    PremiumFeature.BULK_IMPORT,
    PremiumFeature.CUSTOM_CATEGORIES,
    PremiumFeature.MULTI_CURRENCY,
    PremiumFeature.API_ACCESS
  ]);

  private readonly featureLimits: FeatureLimits = {
    [PremiumFeature.BANK_UPLOAD]: 5,
    [PremiumFeature.INTEGRATED_AI_CHAT]: 100,
    [PremiumFeature.TRANSACTION_MATCHING]: 10,
    [PremiumFeature.BULK_IMPORT]: 3,
    [PremiumFeature.API_ACCESS]: 1000,
    [FreeFeature.COPY_PROMPT_AI]: 20,
    [FreeFeature.BASIC_BUDGETS]: 5,
    [FreeFeature.MANUAL_TRANSACTIONS]: 100
  };

  // Cache user subscription status for performance
  private subscriptionCache = new Map<string, { data: UserSubscription; timestamp: number }>();
  private readonly CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

  /**
   * Check if a user can access a specific feature
   */
  async canAccess(userId: string, feature: string): Promise<boolean> {
    // Free features are always available
    if (!this.premiumFeatures.has(feature)) {
      return true;
    }

    // Check user's subscription status
    const subscription = await this.getUserSubscription(userId);
    
    // Check if user has active premium subscription
    if (subscription.isPremium && subscription.subscriptionStatus === 'active') {
      return true;
    }

    // Check if user is in trial period
    if (subscription.subscriptionStatus === 'trial' && subscription.trialEndsAt) {
      if (subscription.trialEndsAt > Date.now()) {
        return true;
      }
    }

    // Check if specific feature is enabled for the user
    if (subscription.features && subscription.features.includes(feature)) {
      return true;
    }

    // Log denied access attempt
    await auditLogger.log({
      userId,
      action: 'feature_access_denied',
      timestamp: Date.now(),
      metadata: {
        feature,
        reason: 'not_premium'
      }
    });

    return false;
  }

  /**
   * Enforce rate limits for a feature
   */
  async enforceLimit(userId: string, feature: string): Promise<{ allowed: boolean; message?: string }> {
    const limit = this.getLimitForFeature(feature);
    
    // Check rate limit
    const canProceed = await rateLimiter.canAttempt(userId, feature, limit);
    
    if (!canProceed) {
      // Log rate limit exceeded
      await auditLogger.log({
        userId,
        action: AuditAction.RATE_LIMIT_EXCEEDED,
        timestamp: Date.now(),
        metadata: {
          feature,
          limit
        }
      });

      return {
        allowed: false,
        message: `Daily limit of ${limit} reached for ${this.getFeatureDisplayName(feature)}`
      };
    }

    // Log successful attempt
    await auditLogger.logSuccess(userId, `${feature}_attempted` as AuditAction, { feature });

    return { allowed: true };
  }

  /**
   * Check if user can access a feature and enforce limits
   */
  async checkAccessWithLimits(userId: string, feature: string): Promise<{ 
    allowed: boolean; 
    message?: string;
    isPremiumFeature?: boolean;
  }> {
    // First check if user can access the feature
    const canAccess = await this.canAccess(userId, feature);
    
    if (!canAccess) {
      return {
        allowed: false,
        message: `${this.getFeatureDisplayName(feature)} is a premium feature. Upgrade to access.`,
        isPremiumFeature: true
      };
    }

    // Then enforce rate limits
    return await this.enforceLimit(userId, feature);
  }

  /**
   * Get user's subscription status
   */
  private async getUserSubscription(userId: string): Promise<UserSubscription> {
    // Check cache first
    const cached = this.subscriptionCache.get(userId);
    if (cached && Date.now() - cached.timestamp < this.CACHE_DURATION) {
      return cached.data;
    }

    try {
      const userDoc = await getDoc(doc(firestore, 'users', userId));
      
      if (!userDoc.exists()) {
        return {
          isPremium: false,
          subscriptionStatus: null
        };
      }

      const userData = userDoc.data();
      const subscription: UserSubscription = {
        isPremium: userData.isPremium === true,
        subscriptionStatus: userData.subscriptionStatus || null,
        trialEndsAt: userData.trialEndsAt,
        subscriptionEndsAt: userData.subscriptionEndsAt,
        features: userData.features || []
      };

      // Update cache
      this.subscriptionCache.set(userId, {
        data: subscription,
        timestamp: Date.now()
      });

      return subscription;
    } catch (error) {
      console.error('Error getting user subscription:', error);
      return {
        isPremium: false,
        subscriptionStatus: null
      };
    }
  }

  /**
   * Get limit for a specific feature
   */
  private getLimitForFeature(feature: string): number {
    return this.featureLimits[feature] || 10; // Default to 10 if not specified
  }

  /**
   * Get display name for a feature
   */
  private getFeatureDisplayName(feature: string): string {
    const displayNames: Record<string, string> = {
      [PremiumFeature.BANK_UPLOAD]: 'Bank Upload',
      [PremiumFeature.INTEGRATED_AI_CHAT]: 'AI Chat Assistant',
      [PremiumFeature.TRANSACTION_MATCHING]: 'Smart Transaction Matching',
      [PremiumFeature.SCHEDULE_ALIGNMENT]: 'Schedule Alignment',
      [PremiumFeature.ADVANCED_CHARTS]: 'Advanced Charts',
      [PremiumFeature.HISTORY_TRACKING]: 'History Tracking',
      [PremiumFeature.BULK_IMPORT]: 'Bulk Import',
      [PremiumFeature.CUSTOM_CATEGORIES]: 'Custom Categories',
      [PremiumFeature.MULTI_CURRENCY]: 'Multi-Currency Support',
      [PremiumFeature.API_ACCESS]: 'API Access',
      [FreeFeature.COPY_PROMPT_AI]: 'AI Budget Assistant',
      [FreeFeature.BASIC_BUDGETS]: 'Basic Budgets',
      [FreeFeature.MANUAL_TRANSACTIONS]: 'Manual Transactions',
      [FreeFeature.BASIC_CATEGORIES]: 'Basic Categories',
      [FreeFeature.BASIC_REPORTS]: 'Basic Reports'
    };

    return displayNames[feature] || feature.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  }

  /**
   * Clear subscription cache for a user
   */
  clearUserCache(userId: string): void {
    this.subscriptionCache.delete(userId);
  }

  /**
   * Clear all subscription cache
   */
  clearAllCache(): void {
    this.subscriptionCache.clear();
  }

  /**
   * Check if a feature is premium
   */
  isPremiumFeature(feature: string): boolean {
    return this.premiumFeatures.has(feature);
  }

  /**
   * Get list of all premium features
   */
  getAllPremiumFeatures(): string[] {
    return Array.from(this.premiumFeatures);
  }

  /**
   * Get remaining attempts for a feature today
   */
  async getRemainingAttempts(userId: string, feature: string): Promise<number> {
    return await rateLimiter.getRemainingAttempts(userId, feature);
  }
}

export const featureGate = new FeatureGateService();