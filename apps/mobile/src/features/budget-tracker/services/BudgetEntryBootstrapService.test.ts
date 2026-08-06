import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { BudgetEntryBootstrapService } from './BudgetEntryBootstrapService';

describe('BudgetEntryBootstrapService', () => {
  beforeEach(() => {
    BudgetEntryBootstrapService.clear();
    vi.clearAllMocks();
  });

  it('loads a planner bootstrap with the core include set', async () => {
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'Planner Budget' },
      permission: 'owner',
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
    });

    const result = await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
      entryPath: '/tracker/budget/budget-1/planner/grid',
    });

    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/bootstrap?include=permission&include=accounts&include=categories&include=flows&include=changes',
    );
    expect(result.permission).toBe('owner');
  });

  it('loads a receipt entry with permission plus the categories and flows the Map pickers need', async () => {
    // Regression: with a permission-only profile, a direct landing on a
    // receipt route left EntityStateStore without flows/categories, so the
    // line-item Map pickers rendered an empty dropdown in edit mode.
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'Receipt Budget' },
      permission: 'owner',
      categories: [],
      flows: [],
    });

    await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
      entryPath: '/tracker/budget/budget-1/receipts',
    });

    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/bootstrap?include=permission&include=categories&include=flows',
    );
  });

  it('dedupes concurrent requests for the same budget and include set', async () => {
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'Budget' },
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
    });

    const [first, second] = await Promise.all([
      BudgetEntryBootstrapService.load({ budgetId: 'budget-1' }),
      BudgetEntryBootstrapService.load({ budgetId: 'budget-1' }),
    ]);

    expect(first).toEqual(second);
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('allows an explicit include override for narrower entry points', async () => {
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'History Budget' },
      permission: 'view',
    });

    await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
      include: ['permission'],
    });

    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/bootstrap?include=permission',
    );
  });

  it('dedupes across different entry paths that resolve to the same include set', async () => {
    // The dedupe key is the resolved include set, not the caller's route label.
    // Two full-core callers must collapse to one request.
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'Planner Budget' },
      permission: 'owner',
      accounts: [],
      categories: [],
      flows: [],
      changes: [],
    });

    const [a, b] = await Promise.all([
      BudgetEntryBootstrapService.load({
        budgetId: 'budget-1',
        entryPath: '/tracker/budget/budget-1/planner/grid',
      }),
      BudgetEntryBootstrapService.load({ budgetId: 'budget-1' }),
    ]);

    expect(a).toEqual(b);
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('does not dedupe when include sets differ', async () => {
    // If a caller explicitly narrows its include set, it must not silently
    // receive the cached full-CORE response from a concurrent caller (that
    // would leak extra fields the caller did not ask for and break the
    // premise that narrow callers pay less on the wire). Verifies the
    // dedupe key is include-set-sensitive.
    mockRequest.mockResolvedValue({
      budget: { id: 'budget-1', nm: 'Budget' },
      permission: 'owner',
    });

    await Promise.all([
      BudgetEntryBootstrapService.load({
        budgetId: 'budget-1',
        entryPath: '/tracker/budget/budget-1/planner/grid',
      }),
      BudgetEntryBootstrapService.load({
        budgetId: 'budget-1',
        include: ['permission'],
      }),
    ]);

    expect(mockRequest).toHaveBeenCalledTimes(2);
    const paths = mockRequest.mock.calls.map((call) => call[1]);
    expect(paths).toContain(
      '/api/budgets/budget-1/bootstrap?include=permission&include=accounts&include=categories&include=flows&include=changes',
    );
    expect(paths).toContain(
      '/api/budgets/budget-1/bootstrap?include=permission',
    );
  });

  it('serves a freshly-resolved result from cache for sequential callers within the TTL window', async () => {
    // Regression guard for the production pattern: BudgetRequiredRoute and
    // TabsContainer both call selectBudget() on mount. TabsContainer's mount
    // runs ~300–600 ms after BudgetRequiredRoute's, by which time the first
    // bootstrap has usually resolved. Without a TTL cache, the in-flight
    // dedupe misses and a duplicate request fires. Production logs on
    // backend-00362-9b5 showed this pattern firing ~50 % of refreshes.
    mockRequest.mockResolvedValueOnce({
      budget: { id: 'budget-1', nm: 'Budget' },
    });

    const first = await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
    });
    const second = await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
    });

    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('refetches after the resolved cache TTL expires', async () => {
    vi.useFakeTimers();
    try {
      mockRequest.mockResolvedValueOnce({
        budget: { id: 'budget-1', nm: 'Budget' },
      });
      await BudgetEntryBootstrapService.load({ budgetId: 'budget-1' });
      expect(mockRequest).toHaveBeenCalledTimes(1);

      // Advance past the 1500 ms cache window. A subsequent load must hit the
      // network again — important for legitimate refetches (SSE reconnect,
      // tab focus staleness) to bypass the cache.
      vi.advanceTimersByTime(2000);

      mockRequest.mockResolvedValueOnce({
        budget: { id: 'budget-1', nm: 'Budget Refreshed' },
      });
      const second = await BudgetEntryBootstrapService.load({
        budgetId: 'budget-1',
      });

      expect(mockRequest).toHaveBeenCalledTimes(2);
      expect(second.budget.nm).toBe('Budget Refreshed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('clear(budgetId) drops cached results so the next load refetches immediately', async () => {
    // Required for explicit invalidation paths — e.g. after a mutation that
    // materially changes the bootstrap payload, the caller can invalidate
    // without waiting for the TTL.
    mockRequest.mockResolvedValueOnce({
      budget: { id: 'budget-1', nm: 'Budget' },
    });
    await BudgetEntryBootstrapService.load({ budgetId: 'budget-1' });
    expect(mockRequest).toHaveBeenCalledTimes(1);

    BudgetEntryBootstrapService.clear('budget-1');

    mockRequest.mockResolvedValueOnce({
      budget: { id: 'budget-1', nm: 'Budget Refreshed' },
    });
    const refreshed = await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
    });

    expect(mockRequest).toHaveBeenCalledTimes(2);
    expect(refreshed.budget.nm).toBe('Budget Refreshed');
  });

  it('clears in-flight entries after a request rejects', async () => {
    mockRequest.mockRejectedValueOnce(new Error('network blip'));
    await expect(
      BudgetEntryBootstrapService.load({ budgetId: 'budget-1' }),
    ).rejects.toThrow('network blip');

    mockRequest.mockResolvedValueOnce({
      budget: { id: 'budget-1', nm: 'Retry OK' },
    });
    const retry = await BudgetEntryBootstrapService.load({
      budgetId: 'budget-1',
    });

    expect(retry.budget.nm).toBe('Retry OK');
  });
});
