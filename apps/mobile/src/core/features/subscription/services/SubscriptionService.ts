/**
 * Subscription Service
 * Manages subscription state and feature access via backend API
 */

import { auth } from '@/core/config/firebase-config';
import type { User } from 'firebase/auth';
import { BehaviorSubject, Observable } from 'rxjs';
import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import {
  dataSyncSSE,
  isSubscriptionChangeEvent,
} from '@/services/DataSyncSSEService';
import { eventAckService } from '@/services/EventAckService';
import type { SubscriptionTier } from '../types';

interface SubscriptionStatus {
  tier: SubscriptionTier;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  features: {
    aiAssistant: boolean;
    advancedCharts: boolean;
    priceIntelligence: boolean;
    unlimitedBudgets: boolean;
  };
  billing?: {
    nextBillingDate?: Date;
    priceId?: string;
  };
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
}

/**
 * Raw shape of the subscription subtree returned by `/api/users/bootstrap`.
 * Kept local to this module so consumers don't need to import from
 * UserBootstrapService just to call hydrateFromBootstrap.
 */
export interface BootstrapSubscriptionData {
  subscriptionStatus?: string;
  subscriptionTier?: string;
  isPremium: boolean;
  subscriptionId?: string | null;
  subscriptionPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string | null;
}

function getOptionalDateTime(value?: Date): number | undefined {
  return value?.getTime();
}

function areSubscriptionStatusesEqual(
  first: SubscriptionStatus | null,
  second: SubscriptionStatus | null,
): boolean {
  if (first === second) return true;
  if (!first || !second) return false;

  return (
    first.tier === second.tier &&
    first.status === second.status &&
    first.subscriptionId === second.subscriptionId &&
    getOptionalDateTime(first.currentPeriodEnd) ===
      getOptionalDateTime(second.currentPeriodEnd) &&
    first.cancelAtPeriodEnd === second.cancelAtPeriodEnd &&
    first.features.aiAssistant === second.features.aiAssistant &&
    first.features.advancedCharts === second.features.advancedCharts &&
    first.features.priceIntelligence === second.features.priceIntelligence &&
    first.features.unlimitedBudgets === second.features.unlimitedBudgets &&
    getOptionalDateTime(first.billing?.nextBillingDate) ===
      getOptionalDateTime(second.billing?.nextBillingDate) &&
    first.billing?.priceId === second.billing?.priceId &&
    first.manualPremiumOverride === second.manualPremiumOverride &&
    first.manualPremiumReason === second.manualPremiumReason
  );
}

export class SubscriptionService {
  private subscriptionStatus$ = new BehaviorSubject<SubscriptionStatus | null>(
    null,
  );
  private loading$ = new BehaviorSubject<boolean>(false);
  private error$ = new BehaviorSubject<string | null>(null);
  private sseUnsubscribe: (() => void) | null = null;
  /**
   * Set when `hydrateFromBootstrap` has populated state for the current
   * sign-in. Suppresses the redundant `/api/subscription/status` fetch that
   * the auth-state listener would otherwise fire immediately after bootstrap.
   * Cleared on sign-out so the next sign-in re-hydrates cleanly.
   */
  private bootstrapHydrated = false;

  constructor() {
    // Listen for auth state changes.
    //
    // Intentionally does NOT fire `/api/subscription/status` here. The auth
    // bootstrap (`/api/users/bootstrap`) already returns the same fields,
    // and AppContext calls `hydrateFromBootstrap` right after the bootstrap
    // resolves. If bootstrap fails, AppContext falls back to
    // `refreshSubscriptionStatus()`. SSE still pushes later changes.
    auth.onAuthStateChanged((user: User | null) => {
      if (user) {
        this.subscribeToSSE();
      } else {
        this.unsubscribeFromSSE();
        this.subscriptionStatus$.next(null);
        this.bootstrapHydrated = false;
      }
    });
  }

  /**
   * Populate subscription state from the `/api/users/bootstrap` payload so
   * we don't need to fire a separate `/api/subscription/status` on sign-in.
   * SSE subscription + `refreshSubscriptionStatus` still handle later
   * changes (cancellation, upgrade, period roll, manual override tweaks).
   */
  hydrateFromBootstrap(data: BootstrapSubscriptionData): void {
    const isPremium = data.isPremium;
    const tier = (data.subscriptionTier ||
      (isPremium ? 'premium' : 'free')) as SubscriptionTier;

    const status: SubscriptionStatus = {
      tier,
      status: data.subscriptionStatus || 'none',
      subscriptionId: data.subscriptionId ?? undefined,
      currentPeriodEnd: data.subscriptionPeriodEnd
        ? new Date(data.subscriptionPeriodEnd)
        : undefined,
      cancelAtPeriodEnd: data.cancelAtPeriodEnd || false,
      features: {
        aiAssistant: isPremium,
        advancedCharts: isPremium,
        priceIntelligence: isPremium,
        unlimitedBudgets: isPremium,
      },
      billing:
        isPremium && data.subscriptionPeriodEnd
          ? { nextBillingDate: new Date(data.subscriptionPeriodEnd) }
          : undefined,
      manualPremiumOverride: data.manualPremiumOverride || false,
      manualPremiumReason: data.manualPremiumReason || undefined,
    };

    if (!areSubscriptionStatusesEqual(this.subscriptionStatus$.value, status)) {
      this.subscriptionStatus$.next(status);
    }
    this.loading$.next(false);
    this.error$.next(null);
    this.bootstrapHydrated = true;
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
          priceIntelligence: true,
          unlimitedBudgets: true,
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

      const url = buildApiUrl('/api/subscription/status');
      const response = await fetchWithAuth(url);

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
          priceIntelligence: isPremium,
          unlimitedBudgets: isPremium,
        },
        billing:
          isPremium && data.subscriptionPeriodEnd
            ? {
                nextBillingDate: new Date(data.subscriptionPeriodEnd),
                priceId: data.priceId,
              }
            : undefined,
        manualPremiumOverride: data.manualPremiumOverride || false,
        manualPremiumReason: data.manualPremiumReason || undefined,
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
          priceIntelligence: false,
          unlimitedBudgets: false,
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

        // ACK the event to prevent replay on reconnect
        const eventId = (event as { metadata?: { eventId?: string } })?.metadata
          ?.eventId;
        if (eventId) {
          eventAckService.queueAck(eventId);
        }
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
   * SSE events don't include manualPremiumOverride (it's in users table, not subscriptions),
   * so we refetch from the API to get complete data
   */
  private handleSubscriptionChange(_data: any): void {
    // Refetch from API to get complete data including manualPremiumOverride
    this.fetchSubscriptionStatus();
  }

  /**
   * Refresh subscription status manually
   */
  async refreshSubscriptionStatus(): Promise<void> {
    await this.fetchSubscriptionStatus();
  }

  /**
   * Handle checkout cancellation
   */
  handleCheckoutCanceled(): void {
    // Checkout was canceled - no action needed
  }
}

export const subscriptionService = new SubscriptionService();
