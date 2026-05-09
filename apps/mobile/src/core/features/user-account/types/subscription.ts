/**
 * Subscription types used by AppContext and AuthContext.
 *
 * Replaced the previous Cordova/native-IAP type module after the app moved
 * to web/PWA only with Paddle as the single billing provider. The richer
 * status type lives in `core/features/subscription/services/SubscriptionService.ts`;
 * the shapes here are the lighter handles the auth/app layer hands around.
 */

export enum SubscriptionStatus {
  Active = 'active',
  Expired = 'expired',
  Cancelled = 'cancelled',
  None = 'none',
}

export interface SubscriptionInfo {
  status: SubscriptionStatus;
  productId?: string;
  expiryDate?: Date;
  startDate?: Date;
  autoRenewing?: boolean;
  lastVerified?: Date;
  orderId?: string;
}

/**
 * Shape the web `subscriptionService` (RxJS BehaviorSubject) emits. Declared
 * structurally so this module does not depend on the subscription feature
 * folder.
 */
export interface SubscriptionServiceStatus {
  tier: string;
  status: string;
  subscriptionId?: string;
  currentPeriodEnd?: Date;
  manualPremiumOverride?: boolean;
}

/**
 * Map the canonical subscription state (the web service's BehaviorSubject
 * value, fed by both `/api/users/bootstrap` hydration and live SSE updates)
 * into the lighter `SubscriptionInfo` handle that AppContext and AuthContext
 * expose to the rest of the app.
 *
 * Past-period detection mirrors `UserBootstrapService.mapSubscriptionInfo`:
 * if the period has rolled over and the user has no manual Premium override,
 * the info is reported as `Expired` so consumers do not keep granting Premium
 * UI past the paid window.
 */
export function buildSubscriptionInfo(
  status: SubscriptionServiceStatus | null,
): SubscriptionInfo | null {
  if (!status) return null;

  const isPremium = status.tier === 'premium';
  let resolvedStatus = isPremium
    ? SubscriptionStatus.Active
    : SubscriptionStatus.None;

  if (
    isPremium &&
    status.currentPeriodEnd &&
    new Date(status.currentPeriodEnd).getTime() < Date.now() &&
    !status.manualPremiumOverride
  ) {
    resolvedStatus = SubscriptionStatus.Expired;
  }

  return {
    status: resolvedStatus,
    productId: status.subscriptionId,
    expiryDate: status.currentPeriodEnd,
    lastVerified: new Date(),
  };
}
