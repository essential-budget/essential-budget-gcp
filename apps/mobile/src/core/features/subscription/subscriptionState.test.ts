import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SubscriptionStatus,
  areSubscriptionStatesEqual,
  buildSubscriptionInfo,
  isDevSubscriptionBypassEnabled,
  mapSubscriptionPayloadToState,
} from './subscriptionState';

describe('mapSubscriptionPayloadToState', () => {
  it('maps a full premium payload to canonical state', () => {
    const state = mapSubscriptionPayloadToState({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionId: 'sub_123',
      subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      manualPremiumOverride: false,
      manualPremiumReason: null,
    });

    expect(state.tier).toBe('premium');
    expect(state.status).toBe('active');
    expect(state.subscriptionId).toBe('sub_123');
    expect(state.currentPeriodEnd?.toISOString()).toBe(
      '2099-01-01T00:00:00.000Z',
    );
    expect(state.cancelAtPeriodEnd).toBe(false);
    expect(state.features).toEqual({
      aiAssistant: true,
      advancedCharts: true,
      priceIntelligence: true,
      unlimitedBudgets: true,
    });
    expect(state.billing?.nextBillingDate?.toISOString()).toBe(
      '2099-01-01T00:00:00.000Z',
    );
    expect(state.manualPremiumOverride).toBe(false);
    expect(state.manualPremiumReason).toBeUndefined();
  });

  it('maps a minimal free payload with sensible defaults', () => {
    const state = mapSubscriptionPayloadToState({ isPremium: false });

    expect(state.tier).toBe('free');
    expect(state.status).toBe('none');
    expect(state.subscriptionId).toBeUndefined();
    expect(state.currentPeriodEnd).toBeUndefined();
    expect(state.cancelAtPeriodEnd).toBe(false);
    expect(state.features).toEqual({
      aiAssistant: false,
      advancedCharts: false,
      priceIntelligence: false,
      unlimitedBudgets: false,
    });
    expect(state.billing).toBeUndefined();
    expect(state.manualPremiumOverride).toBe(false);
  });

  it('falls back to the premium tier from isPremium when tier is missing', () => {
    const state = mapSubscriptionPayloadToState({ isPremium: true });

    expect(state.tier).toBe('premium');
    expect(state.features.aiAssistant).toBe(true);
  });

  it('preserves the cancellation flag', () => {
    const state = mapSubscriptionPayloadToState({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'canceled',
      cancelAtPeriodEnd: true,
    });

    expect(state.status).toBe('canceled');
    expect(state.cancelAtPeriodEnd).toBe(true);
  });

  it('normalizes null ids and reasons to undefined', () => {
    const state = mapSubscriptionPayloadToState({
      isPremium: false,
      subscriptionId: null,
      subscriptionPeriodEnd: null,
      manualPremiumReason: null,
      priceId: null,
    });

    expect(state.subscriptionId).toBeUndefined();
    expect(state.currentPeriodEnd).toBeUndefined();
    expect(state.manualPremiumReason).toBeUndefined();
  });

  it('carries the manual override and reason', () => {
    const state = mapSubscriptionPayloadToState({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      manualPremiumOverride: true,
      manualPremiumReason: 'comp grant',
    });

    expect(state.manualPremiumOverride).toBe(true);
    expect(state.manualPremiumReason).toBe('comp grant');
  });

  it('includes priceId in billing only for premium with a period end', () => {
    const withBilling = mapSubscriptionPayloadToState({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
      priceId: 'pri_123',
    });
    const withoutPeriodEnd = mapSubscriptionPayloadToState({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      priceId: 'pri_123',
    });

    expect(withBilling.billing?.priceId).toBe('pri_123');
    expect(withoutPeriodEnd.billing).toBeUndefined();
  });
});

describe('areSubscriptionStatesEqual', () => {
  const premiumPayload = {
    isPremium: true,
    subscriptionTier: 'premium',
    subscriptionStatus: 'active',
    subscriptionId: 'sub_123',
    subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
    cancelAtPeriodEnd: false,
    manualPremiumOverride: false,
  };

  it('treats independently mapped identical payloads as equal', () => {
    expect(
      areSubscriptionStatesEqual(
        mapSubscriptionPayloadToState(premiumPayload),
        mapSubscriptionPayloadToState({ ...premiumPayload }),
      ),
    ).toBe(true);
  });

  it('detects a changed cancellation flag', () => {
    expect(
      areSubscriptionStatesEqual(
        mapSubscriptionPayloadToState(premiumPayload),
        mapSubscriptionPayloadToState({
          ...premiumPayload,
          cancelAtPeriodEnd: true,
        }),
      ),
    ).toBe(false);
  });

  it('detects a changed period end', () => {
    expect(
      areSubscriptionStatesEqual(
        mapSubscriptionPayloadToState(premiumPayload),
        mapSubscriptionPayloadToState({
          ...premiumPayload,
          subscriptionPeriodEnd: '2099-02-01T00:00:00.000Z',
        }),
      ),
    ).toBe(false);
  });

  it('handles null on either side', () => {
    const state = mapSubscriptionPayloadToState(premiumPayload);

    expect(areSubscriptionStatesEqual(null, null)).toBe(true);
    expect(areSubscriptionStatesEqual(state, null)).toBe(false);
    expect(areSubscriptionStatesEqual(null, state)).toBe(false);
  });
});

describe('buildSubscriptionInfo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-06T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null when the source state is null', () => {
    expect(buildSubscriptionInfo(null)).toBeNull();
  });

  it('reports Active for a premium tier with a future period end', () => {
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'active',
      subscriptionId: 'sub_123',
      currentPeriodEnd: new Date('2026-06-06T12:00:00.000Z'),
    });

    expect(result!.status).toBe(SubscriptionStatus.Active);
    expect(result!.productId).toBe('sub_123');
    expect(result!.expiryDate).toEqual(new Date('2026-06-06T12:00:00.000Z'));
    expect(result!.lastVerified).toEqual(new Date('2026-05-06T12:00:00.000Z'));
  });

  it('reports Active for a premium tier scheduled to cancel at the next period end', () => {
    // The Paddle webhook flips status to "canceled" when the user clicks
    // "Cancel" but the subscription stays Active until the period rolls over.
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'canceled',
      subscriptionId: 'sub_123',
      currentPeriodEnd: new Date('2026-06-06T12:00:00.000Z'),
    });

    expect(result!.status).toBe(SubscriptionStatus.Active);
  });

  it('reports None for a free tier', () => {
    const result = buildSubscriptionInfo({
      tier: 'free',
      status: 'none',
    });

    expect(result!.status).toBe(SubscriptionStatus.None);
    expect(result!.productId).toBeUndefined();
    expect(result!.expiryDate).toBeUndefined();
  });

  it('reports None (not Expired) for a free tier with a past period end', () => {
    // A lapsed subscription arrives from the backend as tier 'free' with the
    // old period end still attached. The canonical mapping reports None; the
    // legacy bootstrap mapper said Expired, but that value was transient
    // (immediately overwritten by the service emission) and no consumer
    // distinguishes the two non-Active statuses.
    const result = buildSubscriptionInfo({
      tier: 'free',
      status: 'none',
      currentPeriodEnd: new Date('2020-01-01T12:00:00.000Z'),
    });

    expect(result!.status).toBe(SubscriptionStatus.None);
  });

  it('reports Expired when the premium period has rolled over without a manual override', () => {
    // Plan D10: expiry is evaluated whenever this mapping runs, so a past
    // period end without an override yields Expired regardless of when the
    // state was originally fetched.
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'active',
      subscriptionId: 'sub_123',
      currentPeriodEnd: new Date('2026-04-01T12:00:00.000Z'),
    });

    expect(result!.status).toBe(SubscriptionStatus.Expired);
  });

  it('keeps Active for a manual-premium override even when the period has rolled over', () => {
    // Comp / promo grants do not have a meaningful period end and should not
    // flip to Expired just because some past date passed.
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'active',
      currentPeriodEnd: new Date('2020-01-01T12:00:00.000Z'),
      manualPremiumOverride: true,
    });

    expect(result!.status).toBe(SubscriptionStatus.Active);
  });

  it('reports Active for a premium tier without a period end', () => {
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'active',
      subscriptionId: 'sub_123',
    });

    expect(result!.status).toBe(SubscriptionStatus.Active);
    expect(result!.expiryDate).toBeUndefined();
  });
});

describe('isDevSubscriptionBypassEnabled', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is disabled unless the env flag is exactly "true"', () => {
    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', '');
    expect(isDevSubscriptionBypassEnabled()).toBe(false);

    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', '1');
    expect(isDevSubscriptionBypassEnabled()).toBe(false);
  });

  it('is enabled on localhost when the env flag is set', () => {
    // jsdom serves tests from http://localhost, matching the guard.
    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', 'true');
    expect(isDevSubscriptionBypassEnabled()).toBe(true);
  });
});
