/**
 * Subscription State Mapping
 *
 * Pure module that owns every conversion between subscription
 * representations:
 *
 * - raw backend payloads (the `subscription` subtree of
 *   `/api/users/bootstrap` and the `/api/subscription/status` response)
 *   into the canonical `SubscriptionState`
 * - canonical `SubscriptionState` into the lightweight `SubscriptionInfo`
 *   handle that AuthContext/AppContext expose to the rest of the app
 *
 * `SubscriptionService` (the canonical mutable store) and
 * `UserBootstrapService` both delegate here so entitlement mapping exists
 * exactly once. Keep this module free of I/O, RxJS, and React.
 *
 * Ownership contract: docs/core-platform/architecture/subscription-state.md
 */

import type { SubscriptionTier } from './types';

/**
 * Lifecycle statuses for the lightweight `SubscriptionInfo` handle.
 * Not to be confused with the raw Paddle status string carried on
 * `SubscriptionState.status`.
 */
export enum SubscriptionStatus {
  Active = 'active',
  Expired = 'expired',
  Cancelled = 'cancelled',
  None = 'none',
}

/**
 * Lightweight subscription handle exposed by `useAuth()` / `useApp()`.
 * Kept for public context compatibility while consumers migrate to the
 * canonical subscription hook (plan D4).
 */
export interface SubscriptionInfo {
  status: SubscriptionStatus;
  productId?: string;
  expiryDate?: Date;
  startDate?: Date;
  autoRenewing?: boolean;
  lastVerified?: Date;
  orderId?: string;
}

export interface SubscriptionFeatures {
  aiAssistant: boolean;
  advancedCharts: boolean;
  priceIntelligence: boolean;
  unlimitedBudgets: boolean;
}

/**
 * Canonical subscription state held by `SubscriptionService`'s
 * BehaviorSubject. `status` is the raw backend/Paddle status string
 * ('active', 'canceled', 'past_due', 'none', ...).
 */
export interface SubscriptionState {
  tier: SubscriptionTier;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  features: SubscriptionFeatures;
  billing?: {
    nextBillingDate?: Date;
    priceId?: string;
  };
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string;
}

/**
 * Raw subscription fields as the backend serializes them. Both
 * `/api/users/bootstrap` (subscription subtree) and
 * `/api/subscription/status` return this shape; only the status endpoint
 * may include `priceId`.
 */
export interface SubscriptionApiPayload {
  subscriptionStatus?: string;
  subscriptionTier?: string;
  isPremium?: boolean;
  subscriptionId?: string | null;
  subscriptionPeriodEnd?: string | null;
  cancelAtPeriodEnd?: boolean;
  manualPremiumOverride?: boolean;
  manualPremiumReason?: string | null;
  priceId?: string | null;
}

/**
 * Minimal slice of `SubscriptionState` needed to derive a
 * `SubscriptionInfo`. Declared structurally so callers can pass the full
 * canonical state or a test literal.
 */
export interface SubscriptionInfoSource {
  tier: string;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  manualPremiumOverride?: boolean;
}

/**
 * Dev-only entitlement bypass (plan D9). Deliberately NOT folded into the
 * canonical stream state: it is consulted at the read boundary by
 * `SubscriptionService.isPremium()` / `hasFeature()` and by the derived
 * booleans of the subscription hook, so every surface honors it
 * consistently without faking stored state.
 */
export function isDevSubscriptionBypassEnabled(): boolean {
  return (
    import.meta.env.VITE_DEV_BYPASS_SUBSCRIPTION === 'true' &&
    window.location.hostname === 'localhost'
  );
}

/**
 * Map a raw backend payload to the canonical state. All service writes
 * (bootstrap hydration, API refresh, dev bypass, error fallback) construct
 * their state through this single function.
 */
export function mapSubscriptionPayloadToState(
  payload: SubscriptionApiPayload,
): SubscriptionState {
  const isPremium = payload.isPremium || false;
  const tier = (payload.subscriptionTier ||
    (isPremium ? 'premium' : 'free')) as SubscriptionTier;
  const currentPeriodEnd = payload.subscriptionPeriodEnd
    ? new Date(payload.subscriptionPeriodEnd)
    : undefined;

  return {
    tier,
    status: payload.subscriptionStatus || 'none',
    subscriptionId: payload.subscriptionId ?? undefined,
    currentPeriodEnd,
    cancelAtPeriodEnd: payload.cancelAtPeriodEnd || false,
    features: {
      aiAssistant: isPremium,
      advancedCharts: isPremium,
      priceIntelligence: isPremium,
      unlimitedBudgets: isPremium,
    },
    billing:
      isPremium && currentPeriodEnd
        ? {
            nextBillingDate: currentPeriodEnd,
            priceId: payload.priceId ?? undefined,
          }
        : undefined,
    manualPremiumOverride: payload.manualPremiumOverride || false,
    manualPremiumReason: payload.manualPremiumReason || undefined,
  };
}

function getOptionalDateTime(value?: Date): number | undefined {
  return value?.getTime();
}

/**
 * Field-wise equality over the canonical state. `SubscriptionService`
 * uses this to suppress duplicate emissions (plan D6): rehydrating the
 * same bootstrap payload or refetching identical status must not emit.
 */
export function areSubscriptionStatesEqual(
  first: SubscriptionState | null,
  second: SubscriptionState | null,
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

/**
 * Derive the lightweight `SubscriptionInfo` handle from canonical state.
 *
 * Past-period detection (plan D10): a premium tier whose
 * `currentPeriodEnd` has rolled over without a manual Premium override is
 * reported as `Expired`, so consumers do not keep granting Premium UI past
 * the paid window. Expiry is evaluated when this mapping runs (every
 * emission and every mount/subscribe); an identical-payload refetch that
 * the service dedupes does not re-run it.
 */
export function buildSubscriptionInfo(
  state: SubscriptionInfoSource | null,
): SubscriptionInfo | null {
  if (!state) return null;

  const isPremium = state.tier === 'premium';
  let resolvedStatus = isPremium
    ? SubscriptionStatus.Active
    : SubscriptionStatus.None;

  if (
    isPremium &&
    state.currentPeriodEnd &&
    new Date(state.currentPeriodEnd).getTime() < Date.now() &&
    !state.manualPremiumOverride
  ) {
    resolvedStatus = SubscriptionStatus.Expired;
  }

  return {
    status: resolvedStatus,
    productId: state.subscriptionId,
    expiryDate: state.currentPeriodEnd,
    lastVerified: new Date(),
  };
}
