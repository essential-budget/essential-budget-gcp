import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubscriptionStatus } from '../types/subscription';

const { mockRequest } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({
      request: mockRequest,
    }),
  },
}));

import { UserBootstrapService } from './UserBootstrapService';

function makeBootstrapResponse(username: string) {
  return {
    username,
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
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('UserBootstrapService', () => {
  beforeEach(() => {
    UserBootstrapService.clear();
    vi.clearAllMocks();
  });

  it('loads bootstrap data and maps subscription info', async () => {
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

  it('notifies subscribers when bootstrap data loads and clears', async () => {
    mockRequest.mockResolvedValue({
      username: 'notified-user',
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
    const listener = vi.fn();
    const unsubscribe = UserBootstrapService.subscribe(listener);

    await UserBootstrapService.load('user-1');
    UserBootstrapService.clear();
    unsubscribe();

    expect(listener).toHaveBeenNthCalledWith(1, null, null);
    expect(listener).toHaveBeenNthCalledWith(
      2,
      'user-1',
      expect.objectContaining({ username: 'notified-user' }),
    );
    expect(listener).toHaveBeenNthCalledWith(3, null, null);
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

  it('force-refreshes without letting stale in-flight bootstrap rewrite cache', async () => {
    const stale = deferred<ReturnType<typeof makeBootstrapResponse>>();
    const fresh = deferred<ReturnType<typeof makeBootstrapResponse>>();
    mockRequest
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(fresh.promise);

    const listener = vi.fn();
    const unsubscribe = UserBootstrapService.subscribe(listener);
    const staleLoad = UserBootstrapService.load('user-1');
    const freshLoad = UserBootstrapService.refresh('user-1');

    expect(mockRequest).toHaveBeenCalledTimes(2);

    fresh.resolve(makeBootstrapResponse('fresh-user'));
    await expect(freshLoad).resolves.toMatchObject({
      username: 'fresh-user',
    });
    expect(UserBootstrapService.getCached('user-1')?.username).toBe(
      'fresh-user',
    );

    stale.resolve(makeBootstrapResponse('stale-user'));
    await expect(staleLoad).resolves.toMatchObject({
      username: 'stale-user',
    });
    expect(UserBootstrapService.getCached('user-1')?.username).toBe(
      'fresh-user',
    );
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ username: 'fresh-user' }),
    );

    unsubscribe();
  });
});
