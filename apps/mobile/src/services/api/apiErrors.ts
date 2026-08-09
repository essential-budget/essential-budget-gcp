/**
 * Dependency-free API error classifiers.
 *
 * Deliberately separate from ApiClient.ts: that module drags the Firebase
 * auth chain in at import time, and these predicates are consumed by leaf
 * components whose tests must not initialize Firebase just to classify an
 * error object.
 */

/**
 * True when an API failure is the backend's requirePremium refusal (403 with
 * code SUBSCRIPTION_REQUIRED). The ONE classifier for "this action needs
 * Premium": premium-gated surfaces (recipe scan, receipt budget sync) route
 * it to the upgrade paywall instead of an error toast, so a stale client
 * whose subscription lapsed mid-session converts instead of dead-ending.
 *
 * The code check duck-types `SanitizedApiError` (ApiClient preserves the
 * server's 403 `code`); the message fallback covers errors that lost their
 * code crossing a seam (e.g. hooks that rethrow plain Errors).
 */
export function isSubscriptionRequiredError(error: unknown): boolean {
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'SUBSCRIPTION_REQUIRED'
  ) {
    return true;
  }
  return error instanceof Error && /premium|subscription/i.test(error.message);
}
