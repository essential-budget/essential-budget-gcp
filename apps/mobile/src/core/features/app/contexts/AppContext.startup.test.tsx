import React, { useEffect } from 'react';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';

const {
  mockUseAuth,
  mockPresent,
  mockBudgetTrackerService,
  mockEnsureUserReady,
  mockLoadBudgetsOrThrow,
  mockGetCurrentUserId,
  budgetsSubject,
  selectedBudgetSubject,
  budgetCreationUsageSubject,
  mockUserBootstrapLoad,
  mockDataSyncIsConnected,
  mockDataSyncIsOpenOrConnecting,
  mockDataSyncConnect,
  mockInitializeSSESync,
  mockPreferencesGet,
} = vi.hoisted(() => {
  function createSubject<T>(initialValue: T) {
    let value = initialValue;
    const subscribers = new Set<(nextValue: T) => void>();

    return {
      asObservable() {
        return {
          subscribe(observer: { next: (nextValue: T) => void }) {
            observer.next(value);
            subscribers.add(observer.next);
            return {
              unsubscribe: () => subscribers.delete(observer.next),
            };
          },
        };
      },
      next(nextValue: T) {
        value = nextValue;
        for (const subscriber of subscribers) {
          subscriber(nextValue);
        }
      },
    };
  }

  const budgets$ = createSubject<Budget[] | null>(null);
  const selectedBudget$ = createSubject<Budget | null>(null);
  const budgetCreationUsage$ = createSubject<{
    used: number;
    limit: number;
  } | null>(null);
  const service = {
    budgets$: budgets$.asObservable(),
    selectedBudget$: selectedBudget$.asObservable(),
    budgetCreationUsage$: budgetCreationUsage$.asObservable(),
    ensureUserReady: vi.fn(),
    loadBudgetsOrThrow: vi.fn(),
    getCurrentUserId: vi.fn(),
    clearUser: vi.fn(),
    dispose: vi.fn(),
  };

  return {
    mockUseAuth: vi.fn(),
    mockPresent: vi.fn(),
    mockBudgetTrackerService: service,
    mockEnsureUserReady: service.ensureUserReady,
    mockLoadBudgetsOrThrow: service.loadBudgetsOrThrow,
    mockGetCurrentUserId: service.getCurrentUserId,
    budgetsSubject: budgets$,
    selectedBudgetSubject: selectedBudget$,
    budgetCreationUsageSubject: budgetCreationUsage$,
    mockUserBootstrapLoad: vi.fn(),
    mockDataSyncIsConnected: vi.fn(),
    mockDataSyncIsOpenOrConnecting: vi.fn(),
    mockDataSyncConnect: vi.fn(),
    mockInitializeSSESync: vi.fn(),
    mockPreferencesGet: vi.fn(),
  };
});

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: mockUseAuth,
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    present: mockPresent,
  }),
}));

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: mockPreferencesGet,
    set: vi.fn(),
  },
}));

vi.mock('@ionic/react', () => ({
  isPlatform: vi.fn(() => false),
}));

vi.mock('@/features/budget-tracker/services/BudgetTrackerService', () => ({
  BudgetTrackerService: {
    getInstance: vi.fn(() => mockBudgetTrackerService),
  },
}));

vi.mock(
  '@/features/budget-tracker/budgets-mgmt/repositories/ApiBudgetService',
  () => ({
    ApiBudgetService: vi.fn(),
  }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/repositories/ApiAccountService',
  () => ({
    ApiAccountService: vi.fn(),
  }),
);
vi.mock(
  '@/features/budget-tracker/categories-mgmt/repositories/ApiCategoryService',
  () => ({
    ApiCategoryService: vi.fn(),
  }),
);
vi.mock(
  '@/features/budget-tracker/items-mgmt/repositories/ApiItemService',
  () => ({
    ApiItemService: vi.fn(),
  }),
);
vi.mock(
  '@/features/budget-tracker/items-mgmt/repositories/ApiItemChangeService',
  () => ({
    ApiItemChangeService: vi.fn(),
  }),
);
vi.mock(
  '@/features/budget-tracker/history/repositories/ApiHistoryService',
  () => ({
    ApiHistoryService: vi.fn(),
  }),
);
vi.mock('@/core/features/user-account/repositories/ApiUserRepository', () => ({
  ApiUserRepository: vi.fn(),
}));
vi.mock(
  '@/core/features/error-logging/repositories/ApiErrorRepository',
  () => ({
    ApiErrorRepository: vi.fn(),
  }),
);
vi.mock('@/services/api/ApiService', () => ({
  ApiService: {
    getInstance: vi.fn(() => ({})),
  },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));

vi.mock('@/core/features/user-account/services/UserBootstrapService', () => ({
  UserBootstrapService: {
    load: mockUserBootstrapLoad,
    updateCached: vi.fn(),
  },
}));

vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: {
    hydrateFromBootstrap: vi.fn(),
    refreshSubscriptionStatus: vi.fn(async () => undefined),
    getSubscriptionStatus: vi.fn(() => ({
      subscribe: vi.fn(() => ({ unsubscribe: vi.fn() })),
    })),
  },
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    isConnected: mockDataSyncIsConnected,
    isOpenOrConnecting: mockDataSyncIsOpenOrConnecting,
    connect: mockDataSyncConnect,
  },
}));

vi.mock('@/services/api/sse-handlers', () => ({
  initializeSSESync: mockInitializeSSESync,
}));

import { AppProvider, useApp } from './AppContext';

function makeBudget(): Budget {
  return {
    id: 'budget-1',
    nm: 'Budget',
    cur: 'USD',
    upd: '2026-07-08T12:00:00.000Z',
    acc: ACCESS_TYPE.PRIVATE,
    sort: 1,
  } as Budget;
}

function Probe({
  onState,
}: {
  onState: (state: {
    budgetStatus: string;
    budgets: Budget[] | null;
    ready: boolean;
  }) => void;
}) {
  const { budgets, budgetListState, isPostgresUserReady } = useApp();

  useEffect(() => {
    onState({
      budgetStatus: budgetListState.status,
      budgets,
      ready: isPostgresUserReady,
    });
  }, [budgetListState.status, budgets, isPostgresUserReady, onState]);

  return null;
}

describe('AppProvider startup lanes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });
    mockUseAuth.mockReturnValue({ user: { uid: 'firebase-user-1' } });
    mockPreferencesGet.mockResolvedValue({ value: null });
    let currentUserId: string | null = null;
    mockGetCurrentUserId.mockImplementation(() => currentUserId);
    mockEnsureUserReady.mockImplementation(async (user: { uid: string }) => {
      currentUserId = user.uid;
    });
    mockDataSyncIsConnected.mockReturnValue(false);
    mockDataSyncIsOpenOrConnecting.mockReturnValue(false);
    budgetsSubject.next(null);
    selectedBudgetSubject.next(null);
    budgetCreationUsageSubject.next(null);
  });

  it('does not let a hanging bootstrap lane block backend readiness, SSE, or budget loading', async () => {
    const budget = makeBudget();
    const onState = vi.fn();
    mockUserBootstrapLoad.mockReturnValue(new Promise(() => {}));
    mockLoadBudgetsOrThrow.mockImplementation(async () => {
      budgetsSubject.next([budget]);
      return [budget];
    });

    render(
      <AppProvider>
        <Probe onState={onState} />
      </AppProvider>,
    );

    await waitFor(() => {
      expect(mockEnsureUserReady).toHaveBeenCalledTimes(1);
      expect(mockUserBootstrapLoad).toHaveBeenCalledTimes(1);
      expect(mockInitializeSSESync).toHaveBeenCalledTimes(1);
      expect(mockDataSyncConnect).toHaveBeenCalledTimes(1);
      expect(mockLoadBudgetsOrThrow).toHaveBeenCalledTimes(1);
      expect(onState).toHaveBeenLastCalledWith({
        budgetStatus: 'ready',
        budgets: [budget],
        ready: true,
      });
    });
  });
});
