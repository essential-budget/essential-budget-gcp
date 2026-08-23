import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

// Hoisted mocks for everything the provider (and the subscription service
// singleton it pulls in) imports at load time.
const {
  mockAuth,
  mockServiceOnAuthStateChanged,
  mockProviderOnAuthStateChanged,
  mockRequest,
  mockFetchWithAuth,
  mockSetErrorLogUser,
} = vi.hoisted(() => {
  const mockServiceOnAuthStateChanged = vi.fn();
  return {
    mockSetErrorLogUser: vi.fn(),
    mockAuth: {
      onAuthStateChanged: mockServiceOnAuthStateChanged,
      currentUser: null as { uid: string } | null,
    },
    mockServiceOnAuthStateChanged,
    mockProviderOnAuthStateChanged: vi.fn(
      (
        _auth: unknown,
        _listener: (user: { uid: string } | null) => Promise<void> | void,
      ) =>
        () => {},
    ),
    mockRequest: vi.fn(),
    mockFetchWithAuth: vi.fn(),
  };
});

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockProviderOnAuthStateChanged,
}));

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
    isConnected: () => false,
    disconnect: vi.fn(),
  },
  isSubscriptionChangeEvent: () => false,
}));

vi.mock('@/services/EventAckService', () => ({
  eventAckService: {
    queueAck: vi.fn(),
  },
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({
      request: mockRequest,
    }),
  },
}));

vi.mock('@/core/features/error-logging/store/errorLog.store', () => ({
  setErrorLogUser: mockSetErrorLogUser,
}));

vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      aiQuotaRefresh$: {
        subscribe: () => ({ unsubscribe: vi.fn() }),
      },
    }),
  },
}));

import { AuthProvider, useAuth } from './AuthContext';
import { UserBootstrapService } from '../services/UserBootstrapService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscriptionStatus } from '@/core/features/subscription/subscriptionState';

type AuthSnapshot = ReturnType<typeof useAuth>;

let captured: AuthSnapshot;

const Probe = () => {
  captured = useAuth();
  return null;
};

/** Fire the firebase listener AuthProvider registered. */
const fireProviderAuthChange = async (user: { uid: string } | null) => {
  const listener = mockProviderOnAuthStateChanged.mock.calls.at(-1)![1];
  await act(async () => {
    await listener(user);
  });
};

/** Fire the auth listener SubscriptionService registered in its constructor. */
const fireServiceAuthChange = (user: { uid: string } | null) => {
  const listener = mockServiceOnAuthStateChanged.mock.calls[0][0] as (
    user: { uid: string } | null,
  ) => void;
  act(() => listener(user));
};

const bootstrapResponse = (username: string, isPremium = false) => ({
  username,
  settings: {},
  aiQuota: {
    percentUsed: 10,
    usedCents: 30,
    limitCents: 300,
    remainingCents: 270,
  },
  subscription: {
    isPremium,
    subscriptionTier: isPremium ? 'premium' : 'free',
    subscriptionStatus: isPremium ? 'active' : 'none',
    subscriptionPeriodEnd: null,
  },
});

describe('AuthContext subscription ownership', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    UserBootstrapService.clear();
    fireServiceAuthChange(null); // reset the subscription singleton
  });

  const renderWithUser = async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await fireProviderAuthChange({ uid: 'user-1' });
  };

  it('exposes subscription values that follow the canonical service', async () => {
    await renderWithUser();
    expect(captured.subscriptionInfo).toBeNull();
    expect(captured.hasActiveSubscription).toBe(false);

    act(() => {
      subscriptionService.hydrateFromBootstrap({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
        subscriptionId: 'sub_auth',
      });
    });

    expect(captured.subscriptionInfo?.status).toBe(SubscriptionStatus.Active);
    expect(captured.subscriptionInfo?.productId).toBe('sub_auth');
    expect(captured.hasActiveSubscription).toBe(true);
  });

  it('takes only username and AI quota from the bootstrap cache', async () => {
    await renderWithUser();
    mockRequest.mockResolvedValue(bootstrapResponse('bootstrap-user'));

    await act(async () => {
      await UserBootstrapService.load('user-1');
    });

    expect(captured.username).toBe('bootstrap-user');
    expect(captured.aiQuota?.remainingCents).toBe(270);
    // Nobody hydrated the service, so subscription state must still be
    // empty: the bootstrap notification alone cannot write it.
    expect(captured.subscriptionInfo).toBeNull();
    expect(captured.hasActiveSubscription).toBe(false);
  });

  it('keeps SSE-fresh subscription state when a bootstrap cache update notifies', async () => {
    // Regression for the updateCached staleness bug: the login-time
    // bootstrap snapshot (free) must not clobber a subscription state that
    // changed mid-session (premium via SSE-triggered refresh).
    await renderWithUser();
    mockRequest.mockResolvedValue(bootstrapResponse('bootstrap-user', false));
    await act(async () => {
      await UserBootstrapService.load('user-1');
    });

    act(() => {
      subscriptionService.hydrateFromBootstrap({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
      });
    });
    expect(captured.hasActiveSubscription).toBe(true);

    // Any cache refresh (username edit, AI quota refresh) re-notifies with
    // the stale login-time subscription snapshot.
    act(() => {
      UserBootstrapService.updateCached('user-1', (current) =>
        current ? { ...current, username: 'renamed-user' } : current,
      );
    });

    expect(captured.username).toBe('renamed-user');
    expect(captured.subscriptionInfo?.status).toBe(SubscriptionStatus.Active);
    expect(captured.hasActiveSubscription).toBe(true);
  });

  it('clears user data and subscription values on sign-out', async () => {
    await renderWithUser();
    mockRequest.mockResolvedValue(bootstrapResponse('bootstrap-user'));
    await act(async () => {
      await UserBootstrapService.load('user-1');
    });
    act(() => {
      subscriptionService.hydrateFromBootstrap({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
      });
    });
    expect(captured.username).toBe('bootstrap-user');
    expect(captured.hasActiveSubscription).toBe(true);

    fireServiceAuthChange(null);
    await fireProviderAuthChange(null);

    expect(captured.username).toBeNull();
    expect(captured.aiQuota).toBeNull();
    expect(captured.subscriptionInfo).toBeNull();
    expect(captured.hasActiveSubscription).toBe(false);
  });
});

describe('AuthContext error log scoping', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockSetErrorLogUser.mockReset();
    UserBootstrapService.clear();
    fireServiceAuthChange(null);
  });

  it('scopes the error log to the signed-in uid and clears it on sign-out', async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    expect(mockSetErrorLogUser).not.toHaveBeenCalled();

    await fireProviderAuthChange({ uid: 'user-1' });
    expect(mockSetErrorLogUser).toHaveBeenCalledTimes(1);
    expect(mockSetErrorLogUser).toHaveBeenLastCalledWith('user-1');

    await fireProviderAuthChange(null);
    expect(mockSetErrorLogUser).toHaveBeenCalledTimes(2);
    expect(mockSetErrorLogUser).toHaveBeenLastCalledWith(null);
  });

  it('re-scopes on an account switch with the new uid', async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );
    await fireProviderAuthChange({ uid: 'user-1' });
    await fireProviderAuthChange({ uid: 'user-2' });

    expect(mockSetErrorLogUser.mock.calls.map(([uid]) => uid)).toEqual([
      'user-1',
      'user-2',
    ]);
  });
});
