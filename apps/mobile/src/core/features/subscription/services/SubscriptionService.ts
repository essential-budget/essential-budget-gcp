/**
 * Subscription Service
 * Canonical mutable subscription store: manages subscription state and
 * feature access via backend API. All state construction delegates to the
 * pure mapping module (../subscriptionState).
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
import {
  areSubscriptionStatesEqual,
  isDevSubscriptionBypassEnabled,
  mapSubscriptionPayloadToState,
  type SubscriptionApiPayload,
  type SubscriptionState,
} from '../subscriptionState';

export class SubscriptionService {
  private subscriptionStatus$ = new BehaviorSubject<SubscriptionState | null>(
    null,
  );
  private loading$ = new BehaviorSubject<boolean>(false);
  private error$ = new BehaviorSubject<string | null>(null);
  private sseUnsubscribe: (() => void) | null = null;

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
        this.emitIfChanged(null);
      }
    });
  }

  /**
   * Single write path for canonical state (plan D6): every producer
   * (bootstrap hydration, API refresh, dev bypass, error fallback, sign-out
   * clear) lands here, and identical states never re-emit. `loading$` and
   * `error$` are side-channel states, not part of this idempotency
   * contract: producers update them even when the emission is suppressed.
   */
  private emitIfChanged(status: SubscriptionState | null): void {
    if (!areSubscriptionStatesEqual(this.subscriptionStatus$.value, status)) {
      this.subscriptionStatus$.next(status);
    }
  }

  /**
   * Populate subscription state from the `/api/users/bootstrap` payload so
   * we don't need to fire a separate `/api/subscription/status` on sign-in.
   * SSE subscription + `refreshSubscriptionStatus` still handle later
   * changes (cancellation, upgrade, period roll, manual override tweaks).
   */
  hydrateFromBootstrap(data: SubscriptionApiPayload): void {
    this.emitIfChanged(mapSubscriptionPayloadToState(data));
    this.loading$.next(false);
    this.error$.next(null);
  }

  /**
   * Get observable subscription status
   */
  getSubscriptionStatus(): Observable<SubscriptionState | null> {
    return this.subscriptionStatus$.asObservable();
  }

  /**
   * Get current subscription status value
   */
  getCurrentStatus(): SubscriptionState | null {
    return this.subscriptionStatus$.value;
  }

  /**
   * Check if user has premium subscription
   */
  isPremium(): boolean {
    // Development bypass for testing premium features
    if (isDevSubscriptionBypassEnabled()) {
      return true;
    }

    const status = this.subscriptionStatus$.value;
    return status?.tier === 'premium';
  }

  /**
   * Check if a specific feature is available
   */
  hasFeature(featureKey: keyof SubscriptionState['features']): boolean {
    // Development bypass for testing premium features
    if (isDevSubscriptionBypassEnabled()) {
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
    if (isDevSubscriptionBypassEnabled()) {
      this.emitIfChanged(
        mapSubscriptionPayloadToState({
          isPremium: true,
          subscriptionTier: 'premium',
          subscriptionStatus: 'active',
        }),
      );
      return;
    }

    this.loading$.next(true);
    this.error$.next(null);

    try {
      const user = auth.currentUser;
      if (!user) {
        this.emitIfChanged(null);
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

      const data = (await response.json()) as SubscriptionApiPayload;

      this.emitIfChanged(mapSubscriptionPayloadToState(data));
      this.loading$.next(false);
    } catch (error) {
      this.error$.next(
        error instanceof Error
          ? error.message
          : 'Failed to fetch subscription status',
      );

      // Set default free tier on error
      this.emitIfChanged(mapSubscriptionPayloadToState({ isPremium: false }));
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
        this.handleSubscriptionChange();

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
  private handleSubscriptionChange(): void {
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
