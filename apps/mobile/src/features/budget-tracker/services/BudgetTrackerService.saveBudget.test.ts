/**
 * BudgetTrackerService.saveBudget passthrough (receipt plan 2026-08-06
 * slice 3): the facade forwards creates to the budget repository and returns
 * the created budget (server-assigned id) so callers like the Welcome
 * modal's receipts-first fork can navigate to the new budget; the duplicate
 * name check still rejects before the repository is touched.
 *
 * Harness: the real service with fake repositories, the same shape the flow
 * delegation suite uses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BehaviorSubject, Subject } from 'rxjs';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const { mockBootstrapLoad } = vi.hoisted(() => ({
  mockBootstrapLoad: vi.fn(),
}));
vi.mock('./BudgetEntryBootstrapService', () => ({
  BudgetEntryBootstrapService: { load: mockBootstrapLoad },
  CORE_BUDGET_ENTRY_INCLUDES: [
    'permission',
    'accounts',
    'categories',
    'flows',
    'changes',
  ],
}));

import { BudgetTrackerService } from './BudgetTrackerService';

const budgets$ = new BehaviorSubject<Budget[] | null>([]);
const saveBudgetMock = vi.fn();

const repositories = {
  userRepository: {
    user$: new BehaviorSubject(null),
    setUser: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  budgetRepository: {
    budgetCreationUsage$: new BehaviorSubject(null),
    budgets$,
    selectedBudget$: new BehaviorSubject<Budget | null>(null),
    getBudgetPermission: vi.fn(async () => 'owner'),
    saveBudget: saveBudgetMock,
    initialize: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  accountRepository: {
    accounts$: new BehaviorSubject(null),
    selectedAccount$: new BehaviorSubject(null),
    setBudgetId: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  categoryRepository: {
    categories$: new BehaviorSubject(null),
    selectedCategory$: new BehaviorSubject(null),
    setBudgetId: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  flowRepository: {
    flows$: new BehaviorSubject(null),
    selectedFlow$: new BehaviorSubject(null),
    setBudgetId: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  flowEventChangeRepository: {
    changes$: new BehaviorSubject(null),
    getCurrentChanges: vi.fn(() => []),
    setBudgetId: vi.fn(async () => undefined),
    generateChangeId: vi.fn(() => 'change-1'),
    dispose: vi.fn(),
  },
  historyRepository: {
    selectedHistoryItem$: new BehaviorSubject(null),
    getResolvedItemsForYear: vi.fn(async () => []),
    setBudgetId: vi.fn(),
    dispose: vi.fn(),
  },
  errorRepository: {
    setUserId: vi.fn(),
    logError: vi.fn(async () => undefined),
    dispose: vi.fn(),
  },
  apiService: {
    historyRefreshTrigger$: new Subject<number>(),
    historyItemsRemoved$: new Subject<string[]>(),
    historyItemsAdded$: new Subject<unknown[]>(),
    budgetAccessRevoked$: new Subject<string>(),
    sseReconnected$: new Subject<void>(),
    budgetRefreshRequired$: new Subject<void>(),
    flowDeleted$: new Subject<string>(),
    dispose: vi.fn(),
  },
};

const service = BudgetTrackerService.getInstance(
  repositories as unknown as Parameters<
    typeof BudgetTrackerService.getInstance
  >[0],
);

function makeBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: '',
    nm: 'My Budget',
    cur: 'USD',
    upd: '2026-08-06T12:00:00.000Z',
    ...overrides,
  } as Budget;
}

beforeEach(() => {
  vi.clearAllMocks();
  budgets$.next([]);
});

describe('BudgetTrackerService.saveBudget', () => {
  it('returns the created budget from the repository (create path)', async () => {
    const created = makeBudget({ id: 'server-1', receiptsFirst: true });
    saveBudgetMock.mockResolvedValue(created);
    const opts = { correlationId: 'corr-1', optimistic: true };

    const result = await service.saveBudget(
      makeBudget({ receiptsFirst: true }),
      true,
      opts,
    );

    expect(result).toBe(created);
    expect(saveBudgetMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: '', nm: 'My Budget' }),
      undefined,
      true,
      opts,
    );
  });

  it('rejects a duplicate name before touching the repository', async () => {
    budgets$.next([makeBudget({ id: 'existing-1', nm: 'my budget' })]);

    await expect(service.saveBudget(makeBudget())).rejects.toThrow(
      'A budget named "My Budget" already exists in your list',
    );
    expect(saveBudgetMock).not.toHaveBeenCalled();
  });

  it('rethrows a repository failure to the caller', async () => {
    saveBudgetMock.mockRejectedValue(new Error('creation failed'));

    await expect(service.saveBudget(makeBudget())).rejects.toThrow(
      'creation failed',
    );
  });
});
