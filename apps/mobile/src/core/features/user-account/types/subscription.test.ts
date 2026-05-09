import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SubscriptionStatus,
  buildSubscriptionInfo,
} from './subscription';

describe('buildSubscriptionInfo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-06T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns null when the source status is null', () => {
    expect(buildSubscriptionInfo(null)).toBeNull();
  });

  it('reports Active for a premium tier with a future period end', () => {
    const result = buildSubscriptionInfo({
      tier: 'premium',
      status: 'active',
      subscriptionId: 'sub_123',
      currentPeriodEnd: new Date('2026-06-06T12:00:00.000Z'),
    });

    expect(result).not.toBeNull();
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

  it('reports Expired when the period has rolled over and there is no manual override', () => {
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
