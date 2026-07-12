/**
 * Subscription state ownership regression suite (plan slice 4.1).
 *
 * Renders the REAL AuthProvider + AppProvider stack with the REAL
 * UserBootstrapService and REAL subscriptionService singleton; only I/O
 * (firebase, HTTP, SSE transport) is mocked. Pins the ownership contract:
 *
 * - the startup bootstrap lane seeds the canonical store exactly once
 * - repeated bootstrap notifications cannot recurse or rewrite subscription
 *   state
 * - an SSE subscription change refetches and updates BOTH contexts, without
 *   writing into the bootstrap cache
 * - logout clears subscription state everywhere
 *
 * Contract: docs/core-platform/architecture/subscription-state.md
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';

const {
  mockAuth,
  mockServiceOnAuthStateChanged,
  mockProviderOnAuthStateChanged,
  mockRequest,
  mockFetchWithAuth,
  mockSseSubscribe,
  mockIsSubscriptionChangeEvent,
  mockBudgetTrackerService,
  mockPresentToast,
} = vi.hoisted(() => {
  const mockServiceOnAuthStateChanged = vi.fn();
  const noopSubject = {
    subscribe: () => ({ unsubscribe: () => {} }),
  };
  return {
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
    mockSseSubscribe: vi.fn(
      (_topic: string, _handler: (event: unknown) => void) => () => {},
    ),
    mockIsSubscriptionChangeEvent: vi.fn(() => false),
    mockBudgetTrackerService: {
      budgets$: noopSubject,
      selectedBudget$: noopSubject,
      budgetCreationUsage$: noopSubject,
      ensureUserReady: vi.fn(async (_user: { uid: string }) => undefined),
      loadBudgetsOrThrow: vi.fn(async () => []),
      getCurrentUserId: vi.fn((): string | null => null),
      clearUser: vi.fn(),
      dispose: vi.fn(),
    },
    // Stable identity: AppProvider's startup effect depends on it, so a
    // fresh fn per render would re-trigger the effect forever.
    mockPresentToast: vi.fn(),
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
    subscribe: mockSseSubscribe,
    isConnected: () => false,
    isOpenOrConnecting: () => true,
    connect: vi.fn(),
    disconnect: vi.fn(),
  },
  isSubscriptionChangeEvent: mockIsSubscriptionChangeEvent,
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

vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      aiQuotaRefresh$: {
        subscribe: () => ({ unsubscribe: vi.fn() }),
      },
    }),
  },
}));

vi.mock('@/services/api/sse-handlers', () => ({
  initializeSSESync: vi.fn(),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ present: mockPresentToast }),
}));

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: null })),
    set: vi.fn(),
  },
}));

vi.mock('@ionic/react', () => ({
  isPlatform: () => false,
}));

vi.mock('@/features/budget-tracker/services/BudgetTrackerService', () => ({
  BudgetTrackerService: {
    getInstance: () => mockBudgetTrackerService,
  },
}));

vi.mock(
  '@/features/budget-tracker/budgets-mgmt/repositories/ApiBudgetService',
  () => ({ ApiBudgetService: vi.fn() }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/repositories/ApiAccountService',
  () => ({ ApiAccountService: vi.fn() }),
);
vi.mock(
  '@/features/budget-tracker/categories-mgmt/repositories/ApiCategoryService',
  () => ({ ApiCategoryService: vi.fn() }),
);
vi.mock(
  '@/features/budget-tracker/items-mgmt/repositories/ApiFlowService',
  () => ({ ApiFlowService: vi.fn() }),
);
vi.mock(
  '@/features/budget-tracker/items-mgmt/repositories/ApiFlowEventChangeService',
  () => ({ ApiFlowEventChangeService: vi.fn() }),
);
vi.mock(
  '@/features/budget-tracker/history/repositories/ApiHistoryService',
  () => ({ ApiHistoryService: vi.fn() }),
);
vi.mock('@/core/features/user-account/repositories/ApiUserRepository', () => ({
  ApiUserRepository: vi.fn(),
}));
vi.mock(
  '@/core/features/error-logging/repositories/ApiErrorRepository',
  () => ({ ApiErrorRepository: vi.fn() }),
);
vi.mock('@/services/api/ApiService', () => ({
  ApiService: { getInstance: vi.fn(() => ({})) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));

import {
  AuthProvider,
  useAuth,
} from '@/core/features/user-account/contexts/AuthContext';
import { AppProvider, useApp } from './AppContext';
import { UserBootstrapService } from '@/core/features/user-account/services/UserBootstrapService';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscriptionStatus } from '@/core/features/subscription/subscriptionState';

// The subscription singleton registers its auth listener in its constructor,
// which ran while the module graph loaded (above). Capture it before any
// vi.clearAllMocks() wipes the recorded call.
const serviceAuthListener = mockServiceOnAuthStateChanged.mock.calls[0][0] as (
  user: { uid: string } | null,
) => void;

let authSnapshot: ReturnType<typeof useAuth>;
let appSnapshot: ReturnType<typeof useApp>;

const Probe = () => {
  authSnapshot = useAuth();
  appSnapshot = useApp();
  return null;
};

const renderStack = () =>
  render(
    <AuthProvider>
      <AppProvider>
        <Probe />
      </AppProvider>
    </AuthProvider>,
  );

const fireProviderAuthChange = async (user: { uid: string } | null) => {
  const listener = mockProviderOnAuthStateChanged.mock.calls.at(-1)![1];
  await act(async () => {
    await listener(user);
  });
};

const fireServiceAuthChange = (user: { uid: string } | null) => {
  act(() => serviceAuthListener(user));
};

const bootstrapResponse = (isPremium: boolean) => ({
  username: 'owner-user',
  settings: {},
  aiQuota: {
    percentUsed: 0,
    usedCents: 0,
    limitCents: 300,
    remainingCents: 300,
  },
  subscription: {
    isPremium,
    subscriptionTier: isPremium ? 'premium' : 'free',
    subscriptionStatus: isPremium ? 'active' : 'none',
    subscriptionPeriodEnd: null,
  },
});

const signIn = async (isPremium: boolean) => {
  mockRequest.mockResolvedValue(bootstrapResponse(isPremium));
  mockAuth.currentUser = { uid: 'user-1' };
  renderStack();
  fireServiceAuthChange({ uid: 'user-1' });
  await fireProviderAuthChange({ uid: 'user-1' });
  await waitFor(() => {
    expect(appSnapshot.isPostgresUserReady).toBe(true);
    expect(authSnapshot.username).toBe('owner-user');
  });
};

describe('subscription state ownership (AuthProvider + AppProvider)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSubscriptionChangeEvent.mockReturnValue(false);
    mockBudgetTrackerService.loadBudgetsOrThrow.mockImplementation(
      async () => [],
    );
    let currentUserId: string | null = null;
    mockBudgetTrackerService.getCurrentUserId.mockImplementation(
      () => currentUserId,
    );
    mockBudgetTrackerService.ensureUserReady.mockImplementation(
      async (user: { uid: string }) => {
        currentUserId = user.uid;
        return undefined;
      },
    );
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });
    mockAuth.currentUser = null;
    UserBootstrapService.clear();
    // Reset the subscription singleton to signed-out state.
    act(() => serviceAuthListener(null));
  });

  it('seeds the canonical store from bootstrap exactly once and survives repeated notifications', async () => {
    const hydrateSpy = vi.spyOn(subscriptionService, 'hydrateFromBootstrap');
    const emissions: unknown[] = [];
    const subscription = subscriptionService
      .getSubscriptionStatus()
      .subscribe((state) => emissions.push(state));
    const baseline = emissions.length;

    await signIn(true);

    await waitFor(() => {
      expect(hydrateSpy).toHaveBeenCalledTimes(1);
      expect(authSnapshot.hasActiveSubscription).toBe(true);
      expect(appSnapshot.canAccessPremiumFeatures).toBe(true);
      expect(authSnapshot.subscriptionInfo?.status).toBe(
        SubscriptionStatus.Active,
      );
      expect(appSnapshot.subscriptionInfo?.status).toBe(
        SubscriptionStatus.Active,
      );
    });
    const afterSeed = emissions.length;
    expect(afterSeed - baseline).toBe(1);

    // Repeated bootstrap notifications (cache refreshes) must not hydrate
    // again, emit again, or rewrite subscription state: this is the
    // recursion edge PR #541 removed, now pinned.
    act(() => {
      UserBootstrapService.updateCached('user-1', (current) =>
        current ? { ...current, username: 'renamed' } : current,
      );
      UserBootstrapService.updateCached('user-1', (current) =>
        current ? { ...current, username: 'renamed-again' } : current,
      );
    });

    expect(hydrateSpy).toHaveBeenCalledTimes(1);
    expect(emissions.length).toBe(afterSeed);
    expect(authSnapshot.hasActiveSubscription).toBe(true);
    expect(authSnapshot.username).toBe('renamed-again');

    subscription.unsubscribe();
    hydrateSpy.mockRestore();
  });

  it('updates both contexts from an SSE subscription change without touching the bootstrap cache', async () => {
    await signIn(false);
    expect(authSnapshot.hasActiveSubscription).toBe(false);
    expect(appSnapshot.canAccessPremiumFeatures).toBe(false);

    // The SSE-triggered refetch returns an upgraded subscription.
    mockIsSubscriptionChangeEvent.mockReturnValue(true);
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => ({
        isPremium: true,
        subscriptionTier: 'premium',
        subscriptionStatus: 'active',
        subscriptionId: 'sub_upgraded',
      }),
    });
    const sseHandler = mockSseSubscribe.mock.calls.at(-1)![1];
    act(() => {
      sseHandler({ metadata: { eventId: 'evt_up' } });
    });

    await waitFor(() => {
      expect(authSnapshot.hasActiveSubscription).toBe(true);
      expect(appSnapshot.canAccessPremiumFeatures).toBe(true);
      expect(appSnapshot.subscriptionInfo?.productId).toBe('sub_upgraded');
    });

    // Ownership contract: subscription state never writes back into the
    // bootstrap cache; it still holds the raw login-time payload.
    expect(
      UserBootstrapService.getCached('user-1')?.subscription.isPremium,
    ).toBe(false);
  });

  it('clears subscription state everywhere on logout', async () => {
    await signIn(true);
    expect(authSnapshot.hasActiveSubscription).toBe(true);

    fireServiceAuthChange(null);
    await fireProviderAuthChange(null);

    await waitFor(() => {
      expect(authSnapshot.subscriptionInfo).toBeNull();
      expect(authSnapshot.hasActiveSubscription).toBe(false);
      expect(appSnapshot.subscriptionInfo).toBeNull();
      expect(appSnapshot.canAccessPremiumFeatures).toBe(false);
    });
    expect(subscriptionService.getCurrentStatus()).toBeNull();
    expect(UserBootstrapService.getCached('user-1')).toBeNull();
  });
});
