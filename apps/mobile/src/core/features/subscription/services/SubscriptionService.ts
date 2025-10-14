/**
 * Subscription Service
 * Manages subscription state and feature access via backend API
 */

import { auth } from '@/core/config/firebase-config';
import type { User } from 'firebase/auth';
import { BehaviorSubject, Observable } from 'rxjs';
import {
  PREMIUM_FEATURES,
  PremiumFeature,
  FEATURE_IDS,
} from '@my-eb-app/shared';
import { buildApiUrl } from '@/config/api';
import {
  dataSyncSSE,
  isSubscriptionChangeEvent,
} from '@/services/DataSyncSSEService';
import type { SubscriptionData, SubscriptionTier } from '../types';

interface SubscriptionStatus {
  tier: SubscriptionTier;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  features: {
    aiAssistant: boolean;
    advancedCharts: boolean;
    dataExport: boolean;
    priceIntelligence: boolean;
    unlimitedBudgets: boolean;
    receiptScanning: boolean;
  };
  billing?: {
    nextBillingDate?: Date;
    priceId?: string;
  };
}

export class SubscriptionService {
  private subscriptionStatus$ = new BehaviorSubject<SubscriptionStatus | null>(
    null,
  );
  private loading$ = new BehaviorSubject<boolean>(false);
  private error$ = new BehaviorSubject<string | null>(null);
  private sseUnsubscribe: (() => void) | null = null;

  constructor() {
    // Listen for auth state changes
    auth.onAuthStateChanged((user: User | null) => {
      if (user) {
        this.fetchSubscriptionStatus();
        this.subscribeToSSE();
      } else {
        this.unsubscribeFromSSE();
        this.subscriptionStatus$.next(null);
      }
    });
  }

  /**
   * Get observable subscription status
   */
  getSubscriptionStatus(): Observable<SubscriptionStatus | null> {
    return this.subscriptionStatus$.asObservable();
  }

  /**
   * Get current subscription status value
   */
  getCurrentStatus(): SubscriptionStatus | null {
    return this.subscriptionStatus$.value;
  }

  /**
   * Check if user has premium subscription
   */
  isPremium(): boolean {
    // Development bypass for testing premium features
    if (
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost'
    ) {
      return true;
    }

    const status = this.subscriptionStatus$.value;
    return status?.tier === 'premium';
  }

  /**
   * Check if a specific feature is available
   */
  hasFeature(featureKey: keyof SubscriptionStatus['features']): boolean {
    // Development bypass for testing premium features
    if (
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost'
    ) {
      return true;
    }

    const status = this.subscriptionStatus$.value;
    return status?.features[featureKey] || false;
  }

  /**
   * Get loading state
   */
  isLoading(): Observable<boolean> {
    return this.loading$.asObservable();
  }

  /**
   * Get error state
   */
  getError(): Observable<string | null> {
    return this.error$.asObservable();
  }

  /**
   * Fetch subscription status from backend API
   */
  private async fetchSubscriptionStatus(): Promise<void> {
    // Development bypass for testing premium features
    if (
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost'
    ) {
      // console.log('[DEV] Subscription bypass enabled - setting premium status');
      this.subscriptionStatus$.next({
        tier: 'premium',
        status: 'active',
        features: {
          aiAssistant: true,
          advancedCharts: true,
          dataExport: true,
          priceIntelligence: true,
          unlimitedBudgets: true,
          receiptScanning: true,
        },
      });
      return;
    }

    this.loading$.next(true);
    this.error$.next(null);

    try {
      const user = auth.currentUser;
      if (!user) {
        this.subscriptionStatus$.next(null);
        this.loading$.next(false);
        return;
      }

      const token = await user.getIdToken();
      const url = buildApiUrl('/api/subscription/status');

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[Frontend] API error response:', errorText);
        throw new Error(
          `Failed to fetch subscription status: ${response.statusText}`,
        );
      }

      const data = await response.json();

      const isPremium = data.isPremium || false;
      const tier = (data.subscriptionTier || 'free') as SubscriptionTier;

      const status: SubscriptionStatus = {
        tier,
        status: data.subscriptionStatus || 'none',
        subscriptionId: data.subscriptionId,
        currentPeriodEnd: data.subscriptionPeriodEnd
          ? new Date(data.subscriptionPeriodEnd)
          : undefined,
        cancelAtPeriodEnd: data.cancelAtPeriodEnd || false,
        features: {
          aiAssistant: isPremium,
          advancedCharts: isPremium,
          dataExport: isPremium,
          priceIntelligence: isPremium,
          unlimitedBudgets: isPremium,
          receiptScanning: isPremium,
        },
        billing:
          isPremium && data.subscriptionPeriodEnd
            ? {
                nextBillingDate: new Date(data.subscriptionPeriodEnd),
                priceId: data.priceId,
              }
            : undefined,
      };

      this.subscriptionStatus$.next(status);
      this.loading$.next(false);
    } catch (error) {
      this.error$.next(
        error instanceof Error
          ? error.message
          : 'Failed to fetch subscription status',
      );

      // Set default free tier on error
      this.subscriptionStatus$.next({
        tier: 'free',
        status: 'none',
        features: {
          aiAssistant: false,
          advancedCharts: false,
          dataExport: false,
          priceIntelligence: false,
          unlimitedBudgets: false,
          receiptScanning: false,
        },
      });
      this.loading$.next(false);
    }
  }

  /**
   * Subscribe to subscription changes via SSE
   */
  private subscribeToSSE(): void {
    this.unsubscribeFromSSE(); // Clear any existing subscription

    // Subscribe to subscription events
    this.sseUnsubscribe = dataSyncSSE.subscribe('subscription', (event) => {
      if (isSubscriptionChangeEvent(event)) {
        this.handleSubscriptionChange(event.data);
      }
    });
  }

  /**
   * Unsubscribe from SSE
   */
  private unsubscribeFromSSE(): void {
    if (this.sseUnsubscribe) {
      this.sseUnsubscribe();
      this.sseUnsubscribe = null;
    }
  }

  /**
   * Handle subscription change event from SSE
   */
  private handleSubscriptionChange(data: any): void {
    const isPremium = data.isPremium || false;
    const tier = (data.tier || 'free') as SubscriptionTier;

    const status: SubscriptionStatus = {
      tier,
      status: data.status || 'none',
      subscriptionId: data.subscriptionId,
      currentPeriodEnd: data.currentPeriodEnd
        ? new Date(data.currentPeriodEnd)
        : undefined,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd || false,
      features: {
        aiAssistant: isPremium,
        advancedCharts: isPremium,
        dataExport: isPremium,
        priceIntelligence: isPremium,
        unlimitedBudgets: isPremium,
        receiptScanning: isPremium,
      },
      billing:
        isPremium && data.currentPeriodEnd
          ? {
              nextBillingDate: new Date(data.currentPeriodEnd),
              priceId: data.priceId,
            }
          : undefined,
    };

    this.subscriptionStatus$.next(status);
  }

  /**
   * Refresh subscription status manually
   */
  async refreshSubscriptionStatus(): Promise<void> {
    await this.fetchSubscriptionStatus();
  }

  /**
   * Get list of premium features with availability status
   */
  getPremiumFeatures(): PremiumFeature[] {
    const status = this.subscriptionStatus$.value;
    const isPremium = status?.tier === 'premium';

    // Development bypass for testing premium features
    const bypassEnabled =
      import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
      window.location.hostname === 'localhost';

    // Map shared premium features to include runtime availability based on subscription status
    return PREMIUM_FEATURES.map((feature) => {
      // Check if feature is enabled based on feature key mapping
      let isAvailable = bypassEnabled || isPremium;

      // Map feature IDs to subscription status feature flags for more granular control if needed
      if (!bypassEnabled && status?.features) {
        switch (feature.id) {
          case FEATURE_IDS.AI_AUTOMATION:
            isAvailable = status.features.aiAssistant || false;
            break;
          case FEATURE_IDS.CHARTS:
            isAvailable = status.features.advancedCharts || false;
            break;
          case 'EXPORT':
            isAvailable = status.features.dataExport || false;
            break;
          case FEATURE_IDS.PRICE_INTELLIGENCE:
            isAvailable = status.features.priceIntelligence || false;
            break;
          case 'UNLIMITED_BUDGETS':
            isAvailable = status.features.unlimitedBudgets || false;
            break;
          case FEATURE_IDS.RECEIPT_SCANNING:
            isAvailable = status.features.receiptScanning || false;
            break;
          case FEATURE_IDS.TRANSACTION_HISTORY:
            // Transaction history doesn't have a specific flag, use premium status
            isAvailable = isPremium;
            break;
          default:
            isAvailable = isPremium;
        }
      }

      return {
        ...feature,
        available: isAvailable,
      };
    });
  }

  /**
   * Handle post-checkout success
   */
  async handleCheckoutSuccess(sessionId?: string): Promise<void> {
    // If we have a session ID, process it with the backend first
    if (sessionId) {
      console.log('Processing checkout success for session:', sessionId);
      try {
        const { stripeService } = await import('./StripeService');
        await stripeService.processCheckoutSuccess(sessionId);
        console.log('Checkout success processed, subscription created');
      } catch (error) {
        console.error('Failed to process checkout success:', error);
      }
    }
  }

  /**
   * Handle checkout cancellation
   */
  handleCheckoutCanceled(): void {
    console.log('Checkout was canceled');
  }
}

export const subscriptionService = new SubscriptionService();
