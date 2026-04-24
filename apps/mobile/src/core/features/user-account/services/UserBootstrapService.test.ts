import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionPlatform, SubscriptionStatus } from './SubscriptionService/types';

const { mockRequest, mockIsNative } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockIsNative: vi.fn(() => false),
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({
      request: mockRequest,
    }),
  },
}));

vi.mock('@/core/features/platform/services/PlatformService', () => ({
  PlatformService: {
    isNative: mockIsNative,
  },
}));

import { UserBootstrapService } from './UserBootstrapService';

describe('UserBootstrapService', () => {
  beforeEach(() => {
    UserBootstrapService.clear();
    vi.clearAllMocks();
    mockIsNative.mockReturnValue(false);
  });

  it('loads bootstrap data and maps subscription info for web', async () => {
    mockRequest.mockResolvedValue({
      username: 'bootstrap-user',
      settings: { aiEnabled: false, maxEvtDay: 3 },
      aiQuota: {
        percentUsed: 25,
        usedCents: 75,
        limitCents: 300,
        remainingCents: 225,
      },
      subscription: {
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
        subscriptionId: 'sub_123',
        subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
      },
    });

    const result = await UserBootstrapService.load('user-1');

    expect(mockRequest).toHaveBeenCalledWith('GET', '/api/users/bootstrap');
    expect(result.username).toBe('bootstrap-user');
    expect(result.settings.aiEnabled).toBe(false);
    expect(result.aiQuota.remainingCents).toBe(225);
    expect(result.subscriptionInfo.status).toBe(SubscriptionStatus.Active);
    expect(result.subscriptionInfo.platform).toBe(SubscriptionPlatform.Web);
    expect(result.subscriptionInfo.productId).toBe('sub_123');
    // Raw subscription payload is exposed verbatim so subscriptionService
    // can hydrate from it without a separate /api/subscription/status call.
    expect(result.subscription.isPremium).toBe(true);
    expect(result.subscription.subscriptionTier).toBe('premium');
    expect(result.subscription.subscriptionStatus).toBe('active');
    expect(result.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it('dedupes concurrent loads and caches later reads for the same user', async () => {
    mockRequest.mockResolvedValue({
      username: 'cached-user',
      settings: {},
      aiQuota: {
        percentUsed: 0,
        usedCents: 0,
        limitCents: 300,
        remainingCents: 300,
      },
      subscription: {
        isPremium: false,
        subscriptionPeriodEnd: null,
      },
    });

    const [first, second] = await Promise.all([
      UserBootstrapService.load('user-1'),
      UserBootstrapService.load('user-1'),
    ]);

    const third = await UserBootstrapService.load('user-1');

    expect(first).toEqual(second);
    expect(third).toEqual(first);
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('marks past subscriptions as expired when there is no manual override', async () => {
    mockRequest.mockResolvedValue({
      username: 'expired-user',
      settings: {},
      aiQuota: {
        percentUsed: 100,
        usedCents: 300,
        limitCents: 300,
        remainingCents: 0,
      },
      subscription: {
        isPremium: false,
        subscriptionId: 'sub_old',
        subscriptionPeriodEnd: '2000-01-01T00:00:00.000Z',
        manualPremiumOverride: false,
      },
    });

    const result = await UserBootstrapService.load('user-1');

    expect(result.subscriptionInfo.status).toBe(SubscriptionStatus.Expired);
  });
});
