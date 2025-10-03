/**
 * Subscription Service
 * Manages subscription state and feature access
 */

import { auth, db } from '@/core/config/firebase-config';
import type { User } from 'firebase/auth';
import { doc, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { BehaviorSubject, Observable } from 'rxjs';
import { PREMIUM_FEATURES, PremiumFeature, FEATURE_IDS } from '@my-eb-app/shared';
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
  private subscriptionStatus$ = new BehaviorSubject<SubscriptionStatus | null>(null);
  private loading$ = new BehaviorSubject<boolean>(false);
  private error$ = new BehaviorSubject<string | null>(null);
  private firestoreUnsubscribe: Unsubscribe | null = null;

  constructor() {
    console.log('[SubscriptionService] Constructor called - setting up auth listener');
    // Listen for auth state changes
    auth.onAuthStateChanged((user: User | null) => {
      console.log('[SubscriptionService] Auth state changed - user:', user?.uid || 'null');
      console.log('[SubscriptionService] User email:', user?.email || 'null');

      if (user) {
        console.log('[SubscriptionService] Auth state changed - user authenticated with UID:', user.uid);
        this.subscribeToSubscriptionStatus(user.uid);
      } else {
        console.log('[SubscriptionService] Auth state changed - user logged out');
        this.unsubscribeFromFirestore();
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
    console.log('[SubscriptionService] isPremium check - Current status:', status);
    console.log('[SubscriptionService] isPremium check - Tier:', status?.tier);
    const isPremium = status?.tier === 'premium';
    console.log('[SubscriptionService] isPremium result:', isPremium);
    return isPremium;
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
   * Subscribe to subscription status from Firestore
   */
  private subscribeToSubscriptionStatus(userId: string): void {
    // Unsubscribe from any existing subscription
    this.unsubscribeFromFirestore();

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

    console.log('[SubscriptionService] Setting up Firestore subscription for user:', userId);

    // Subscribe to the subscription document in Firestore
    const subscriptionRef = doc(db, 'subscriptions', userId);
    console.log('[SubscriptionService] Subscription document path:', subscriptionRef.path);

    this.firestoreUnsubscribe = onSnapshot(
      subscriptionRef,
      (snapshot) => {
        console.log('[SubscriptionService] Firestore subscription update received');
        console.log('[SubscriptionService] Snapshot exists:', snapshot.exists());
        console.log('[SubscriptionService] Snapshot ID:', snapshot.id);

        if (!snapshot.exists()) {
          console.log('[SubscriptionService] No subscription document found - user is on free tier');
          console.log('[SubscriptionService] Document path checked:', snapshot.ref.path);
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
          return;
        }

        const data = snapshot.data();
        console.log('[SubscriptionService] Raw subscription data from Firestore:', JSON.stringify(data, null, 2));
        console.log('[SubscriptionService] Subscription status field:', data.status);
        console.log('[SubscriptionService] Subscription ID:', data.subscriptionId);
        console.log('[SubscriptionService] Stripe Customer ID:', data.stripeCustomerId);

        // Check if subscription is active
        const isActive = ['active', 'trialing'].includes(data.status);
        console.log('[SubscriptionService] Is subscription active?', isActive, 'Status:', data.status);
        console.log('[SubscriptionService] Tier from Firestore:', data.tier);

        // Premium only if BOTH active AND tier is premium
        const isPremium = isActive && data.tier === 'premium';
        const tier = isPremium ? 'premium' : 'free';
        console.log('[SubscriptionService] Final tier determination:', tier, 'isPremium:', isPremium);

        // Convert Firestore Timestamps to Date objects
        const currentPeriodEnd = data.currentPeriodEnd?.toDate?.() || null;
        const nextBillingDate = currentPeriodEnd;
        console.log('[SubscriptionService] Current period end:', currentPeriodEnd);

        const status: SubscriptionStatus = {
          tier: tier as 'free' | 'premium',
          status: data.status || 'none',
          subscriptionId: data.subscriptionId,
          currentPeriodEnd,
          cancelAtPeriodEnd: data.cancelAtPeriodEnd || false,
          features: {
            aiAssistant: isPremium,
            advancedCharts: isPremium,
            dataExport: isPremium,
            priceIntelligence: isPremium,
            unlimitedBudgets: isPremium,
            receiptScanning: isPremium,
          },
          billing: isPremium ? {
            nextBillingDate,
            priceId: data.priceId,
          } : undefined,
        };

        console.log('[SubscriptionService] Final status object:', JSON.stringify(status, null, 2));
        this.subscriptionStatus$.next(status);
        this.loading$.next(false);
        console.log('[SubscriptionService] Status updated from Firestore successfully, tier:', status.tier);
      },
      (error) => {
        console.error('[SubscriptionService] Firestore subscription error:', error);
        this.error$.next(error instanceof Error ? error.message : 'Failed to subscribe to updates');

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
    );
  }

  /**
   * Unsubscribe from Firestore updates
   */
  private unsubscribeFromFirestore(): void {
    if (this.firestoreUnsubscribe) {
      console.log('[SubscriptionService] Unsubscribing from Firestore');
      this.firestoreUnsubscribe();
      this.firestoreUnsubscribe = null;
    }
  }

  /**
   * Refresh subscription status (kept for backward compatibility)
   * This now just logs that real-time updates are active
   */
  async refreshSubscriptionStatus(): Promise<void> {
    console.log('[SubscriptionService] Real-time subscription is active, no manual refresh needed');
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

    // Map shared premium features to include runtime availability based on subscription status
    return PREMIUM_FEATURES.map(feature => {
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
        // Continue - Firestore subscription will update automatically
      }
    }

    // Firestore subscription will automatically update when webhook processes the payment
    console.log('Waiting for Firestore subscription to update...');
  }

  /**
   * Handle checkout cancellation
   */
  handleCheckoutCanceled(): void {
    console.log('Checkout was canceled');
  }
}

export const subscriptionService = new SubscriptionService();