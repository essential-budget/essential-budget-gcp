/**
 * isSubscriptionRequiredError: the ONE classifier premium-gated surfaces use
 * to route a server refusal to the upgrade paywall instead of an error toast.
 * Misclassifying in either direction hurts: a false negative dead-ends a
 * lapsed subscriber in a retry loop that can only refuse again, a false
 * positive paywalls a plain network failure.
 */

import { describe, it, expect } from 'vitest';
import { isSubscriptionRequiredError } from './apiErrors';

/** ApiClient's SanitizedApiError shape without importing its Firebase chain. */
function sanitizedError(message: string, code: string): Error {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

describe('isSubscriptionRequiredError', () => {
  it('recognizes the sanitized SUBSCRIPTION_REQUIRED refusal by code', () => {
    expect(
      isSubscriptionRequiredError(
        sanitizedError('Nope.', 'SUBSCRIPTION_REQUIRED'),
      ),
    ).toBe(true);
  });

  it('recognizes the code on a bare object (no Error prototype)', () => {
    expect(isSubscriptionRequiredError({ code: 'SUBSCRIPTION_REQUIRED' })).toBe(
      true,
    );
  });

  it('falls back to the message for plain rethrown Errors', () => {
    expect(
      isSubscriptionRequiredError(
        new Error('This feature requires an active premium subscription.'),
      ),
    ).toBe(true);
    expect(
      isSubscriptionRequiredError(new Error('Premium subscription required')),
    ).toBe(true);
  });

  it('never classifies other sanitized codes as a premium refusal', () => {
    // A generic 403 sanitizes to FORBIDDEN with a permission message; it is
    // an access problem, not a conversion moment.
    expect(
      isSubscriptionRequiredError(
        sanitizedError(
          "You don't have permission to perform this action.",
          'FORBIDDEN',
        ),
      ),
    ).toBe(false);
    expect(
      isSubscriptionRequiredError(
        sanitizedError('Too many requests.', 'RATE_LIMITED'),
      ),
    ).toBe(false);
  });

  it('never classifies plain failures or non-errors', () => {
    expect(isSubscriptionRequiredError(new Error('network down'))).toBe(false);
    expect(isSubscriptionRequiredError(undefined)).toBe(false);
    expect(isSubscriptionRequiredError(null)).toBe(false);
    expect(isSubscriptionRequiredError('subscription')).toBe(false);
  });
});
