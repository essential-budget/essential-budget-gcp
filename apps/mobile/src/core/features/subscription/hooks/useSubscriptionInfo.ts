/**
 * Canonical React handle on subscription state.
 *
 * Subscribes to the `SubscriptionService` BehaviorSubject (the only mutable
 * subscription truth) and derives the lightweight values contexts and
 * components consume. Built on `useSyncExternalStore` so unmounted
 * components can never receive a late setState and concurrent renders
 * cannot tear.
 *
 * Ownership contract: docs/core-platform/architecture/subscription-state.md
 */

import { useMemo, useSyncExternalStore } from 'react';
import { subscriptionService } from '../services/SubscriptionService';
import {
  SubscriptionStatus,
  buildSubscriptionInfo,
  isDevSubscriptionBypassEnabled,
  type SubscriptionInfo,
} from '../subscriptionState';

export interface UseSubscriptionInfoResult {
  subscriptionInfo: SubscriptionInfo | null;
  /**
   * Reactive equivalent of `subscriptionService.isPremium()` (dev bypass OR
   * premium tier), for call sites migrated off direct service reads. Unlike
   * `hasActiveSubscription` it does not apply past-period expiry mapping,
   * mirroring the service method exactly (plan 3.2: migrated premium gates
   * keep current behavior).
   */
  isPremium: boolean;
  hasActiveSubscription: boolean;
  canAccessPremiumFeatures: boolean;
}

// Module-level store bindings: stable identities so useSyncExternalStore
// never resubscribes between renders.
function subscribeToService(onStoreChange: () => void): () => void {
  const subscription = subscriptionService
    .getSubscriptionStatus()
    .subscribe(() => onStoreChange());
  return () => subscription.unsubscribe();
}

function getServiceSnapshot() {
  // BehaviorSubject value: referentially stable between emissions, which is
  // exactly what useSyncExternalStore needs from a snapshot.
  return subscriptionService.getCurrentStatus();
}

export function useSubscriptionInfo(): UseSubscriptionInfoResult {
  const state = useSyncExternalStore(subscribeToService, getServiceSnapshot);

  return useMemo(() => {
    const subscriptionInfo = buildSubscriptionInfo(state);
    // Dev bypass is a read-boundary concern (plan D9): it is applied to the
    // derived booleans here, never written into the canonical stream.
    const devBypass = isDevSubscriptionBypassEnabled();
    const hasActiveSubscription =
      devBypass || subscriptionInfo?.status === SubscriptionStatus.Active;

    return {
      subscriptionInfo,
      isPremium: devBypass || state?.tier === 'premium',
      hasActiveSubscription,
      canAccessPremiumFeatures: hasActiveSubscription,
    };
  }, [state]);
}
