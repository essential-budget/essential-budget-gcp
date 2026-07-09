import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

// Hoisted mocks for the modules the service singleton imports at load time.
const { mockAuth, mockOnAuthStateChanged, mockFetchWithAuth } = vi.hoisted(
  () => {
    const mockOnAuthStateChanged = vi.fn();
    return {
      mockAuth: {
        onAuthStateChanged: mockOnAuthStateChanged,
        currentUser: null as { uid: string } | null,
      },
      mockOnAuthStateChanged,
      mockFetchWithAuth: vi.fn(),
    };
  },
);

vi.mock('@/core/config/firebase-config', () => ({
  auth: mockAuth,
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => path,
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: vi.fn(() => () => {}),
  },
  isSubscriptionChangeEvent: () => false,
}));

vi.mock('@/services/EventAckService', () => ({
  eventAckService: {
    queueAck: vi.fn(),
  },
}));

// Import AFTER mocks are registered: the hook pulls in the service singleton.
import { useSubscriptionInfo } from './useSubscriptionInfo';
import { subscriptionService } from '../services/SubscriptionService';
import { SubscriptionStatus } from '../subscriptionState';

/** The listener SubscriptionService registered with auth in its constructor. */
const fireAuthStateChange = (user: { uid: string } | null) => {
  const listener = mockOnAuthStateChanged.mock.calls[0][0] as (
    user: { uid: string } | null,
  ) => void;
  act(() => listener(user));
};

const hydrate = (
  payload: Parameters<typeof subscriptionService.hydrateFromBootstrap>[0],
) => {
  act(() => subscriptionService.hydrateFromBootstrap(payload));
};

describe('useSubscriptionInfo', () => {
  beforeEach(() => {
    // Reset the singleton to signed-out state between tests.
    fireAuthStateChange(null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the signed-out defaults before any state exists', () => {
    const { result } = renderHook(() => useSubscriptionInfo());

    expect(result.current.subscriptionInfo).toBeNull();
    expect(result.current.hasActiveSubscription).toBe(false);
    expect(result.current.canAccessPremiumFeatures).toBe(false);
  });

  it('updates when the service emits a new state', () => {
    const { result } = renderHook(() => useSubscriptionInfo());

    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionId: 'sub_hook',
      subscriptionPeriodEnd: '2099-01-01T00:00:00.000Z',
    });

    expect(result.current.subscriptionInfo?.status).toBe(
      SubscriptionStatus.Active,
    );
    expect(result.current.subscriptionInfo?.productId).toBe('sub_hook');
    expect(result.current.hasActiveSubscription).toBe(true);
    expect(result.current.canAccessPremiumFeatures).toBe(true);
  });

  it('keeps the same result object between renders when nothing emitted', () => {
    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });
    const { result, rerender } = renderHook(() => useSubscriptionInfo());

    const first = result.current;
    rerender();

    expect(result.current).toBe(first);
  });

  it('returns null info when the user signs out', () => {
    const { result } = renderHook(() => useSubscriptionInfo());
    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });
    expect(result.current.hasActiveSubscription).toBe(true);

    fireAuthStateChange(null);

    expect(result.current.subscriptionInfo).toBeNull();
    expect(result.current.hasActiveSubscription).toBe(false);
  });

  it('maps an expired premium period to a non-active subscription', () => {
    const { result } = renderHook(() => useSubscriptionInfo());

    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
      subscriptionPeriodEnd: '2000-01-01T00:00:00.000Z',
    });

    expect(result.current.subscriptionInfo?.status).toBe(
      SubscriptionStatus.Expired,
    );
    expect(result.current.hasActiveSubscription).toBe(false);
    expect(result.current.canAccessPremiumFeatures).toBe(false);
    // isPremium mirrors subscriptionService.isPremium() (tier check only, no
    // expiry mapping) so migrated call sites keep their exact behavior.
    expect(result.current.isPremium).toBe(true);
  });

  it('tracks isPremium reactively from the canonical tier', () => {
    const { result } = renderHook(() => useSubscriptionInfo());
    expect(result.current.isPremium).toBe(false);

    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });
    expect(result.current.isPremium).toBe(true);

    hydrate({ isPremium: false, subscriptionStatus: 'none' });
    expect(result.current.isPremium).toBe(false);
  });

  it('forces the derived booleans true under the dev bypass', () => {
    vi.stubEnv('VITE_DEV_BYPASS_SUBSCRIPTION', 'true');
    const { result } = renderHook(() => useSubscriptionInfo());

    hydrate({ isPremium: false, subscriptionStatus: 'none' });

    // The stream state stays honest (free tier); only the derived booleans
    // grant access (plan D9).
    expect(result.current.subscriptionInfo?.status).toBe(
      SubscriptionStatus.None,
    );
    expect(result.current.isPremium).toBe(true);
    expect(result.current.hasActiveSubscription).toBe(true);
    expect(result.current.canAccessPremiumFeatures).toBe(true);
  });

  it('never updates state after unmount', () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const { unmount } = renderHook(() => useSubscriptionInfo());

    unmount();
    hydrate({
      isPremium: true,
      subscriptionTier: 'premium',
      subscriptionStatus: 'active',
    });

    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
