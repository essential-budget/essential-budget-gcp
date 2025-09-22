/**
 * Subscription Service
 * Manages subscription state and feature access
 */

import { auth } from '@/core/config/firebase-config';
import type { User } from 'firebase/auth';
import { BehaviorSubject, Observable } from 'rxjs';
import type { SubscriptionData, SubscriptionTier, PremiumFeature } from '../types';
import { buildApiUrl } from '@/config/api';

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
  private subscriptionStatus$ = new BehaviorSubject<SubscriptionStatus | null>(null);
  private loading$ = new BehaviorSubject<boolean>(false);
  private error$ = new BehaviorSubject<string | null>(null);

  constructor() {
    // Listen for auth state changes
    auth.onAuthStateChanged((user: User | null) => {
      if (user) {
        this.refreshSubscriptionStatus();
      } else {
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
    if (import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
        window.location.hostname === 'localhost') {
      console.log('[DEV] Subscription bypass enabled');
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
    if (import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
        window.location.hostname === 'localhost') {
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
   * Refresh subscription status from backend
   */
  async refreshSubscriptionStatus(): Promise<void> {
    const user = auth.currentUser;
    if (!user) {
      console.log('[SubscriptionService] No authenticated user');
      this.subscriptionStatus$.next(null);
      return;
    }

    // Development bypass for testing premium features
    if (import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
        window.location.hostname === 'localhost') {
      console.log('[DEV] Subscription bypass enabled - setting premium status');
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
      const token = await user.getIdToken();
      const url = buildApiUrl('/api/subscription/status');

      console.log('[SubscriptionService] Fetching subscription status from:', url);

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });

      console.log('[SubscriptionService] Response status:', response.status);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[SubscriptionService] Error response:', errorText);
        throw new Error(`HTTP ${response.status}: ${errorText || 'Failed to fetch subscription status'}`);
      }

      const status: SubscriptionStatus = await response.json();
      console.log('[SubscriptionService] Received status:', status);

      // Convert date strings to Date objects
      if (status.currentPeriodEnd) {
        status.currentPeriodEnd = new Date(status.currentPeriodEnd);
      }
      if (status.billing?.nextBillingDate) {
        status.billing.nextBillingDate = new Date(status.billing.nextBillingDate);
      }

      this.subscriptionStatus$.next(status);
      console.log('[SubscriptionService] Status updated successfully');
    } catch (error) {
      console.error('[SubscriptionService] Failed to refresh subscription status:', error);
      this.error$.next(error instanceof Error ? error.message : 'Unknown error');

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
    } finally {
      this.loading$.next(false);
    }
  }

  /**
   * Get list of premium features with availability status
   */
  getPremiumFeatures(): PremiumFeature[] {
    const status = this.subscriptionStatus$.value;
    const isPremium = status?.tier === 'premium';

    // Development bypass for testing premium features
    const bypassEnabled = import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
                          window.location.hostname === 'localhost';

    return [
      {
        id: 'ai-assistant',
        name: 'AI Assistant',
        description: 'Get intelligent budget suggestions and insights',
        icon: 'sparkles',
        available: bypassEnabled || status?.features.aiAssistant || false,
      },
      {
        id: 'advanced-charts',
        name: 'Advanced Charts',
        description: 'Visualize your spending with detailed analytics',
        icon: 'statsChart',
        available: bypassEnabled || status?.features.advancedCharts || false,
      },
      {
        id: 'data-export',
        name: 'Data Export',
        description: 'Export your data in various formats',
        icon: 'download',
        available: bypassEnabled || status?.features.dataExport || false,
      },
      {
        id: 'price-intelligence',
        name: 'Price Intelligence',
        description: 'Get smart shopping recommendations',
        icon: 'pricetag',
        available: bypassEnabled || status?.features.priceIntelligence || false,
      },
      {
        id: 'unlimited-budgets',
        name: 'Unlimited Budgets',
        description: 'Create as many budgets as you need',
        icon: 'wallet',
        available: bypassEnabled || status?.features.unlimitedBudgets || false,
      },
      {
        id: 'receipt-scanning',
        name: 'Receipt Scanning',
        description: 'Scan and track receipts automatically',
        icon: 'camera',
        available: bypassEnabled || status?.features.receiptScanning || false,
      },
    ];
  }

  /**
   * Handle post-checkout success
   */
  async handleCheckoutSuccess(sessionId?: string): Promise<void> {
    // Refresh subscription status after successful checkout
    await this.refreshSubscriptionStatus();
    
    // Optional: Log successful conversion
    if (sessionId) {
      console.log('Checkout successful:', sessionId);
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