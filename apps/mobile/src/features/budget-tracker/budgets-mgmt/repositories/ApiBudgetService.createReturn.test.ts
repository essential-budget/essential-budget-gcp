/**
 * ApiBudgetService.saveBudget return contract (receipt plan 2026-08-06
 * slice 3): a create (empty id) returns the created budget with its
 * server-assigned id so callers can act on the new budget (the Welcome
 * modal's receipts-first fork navigates to its Receipts tab); an update
 * returns undefined. The select flag still drives selection on create.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    updateBudget: vi.fn(async (..._args: unknown[]) => undefined),
    createBudget: vi.fn(),
    selectBudget: vi.fn(),
    budgets$: { subscribe: () => ({ unsubscribe() {} }) },
  },
}));

vi.mock('@/services/api/ApiService', () => ({
  ApiService: { getInstance: () => mockApi },
}));

import { ApiBudgetService } from './ApiBudgetService';

function makeBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: '',
    nm: 'My Budget',
    cur: 'USD',
    upd: '2026-08-06T12:00:00.000Z',
    ...overrides,
  } as Budget;
}

beforeEach(() => vi.clearAllMocks());

describe('ApiBudgetService.saveBudget create/update return contract', () => {
  it('returns the created budget (server-assigned id) on create', async () => {
    const created = makeBudget({ id: 'server-1', receiptsFirst: true });
    mockApi.createBudget.mockResolvedValue(created);
    const service = new ApiBudgetService();

    const result = await service.saveBudget(
      makeBudget({ receiptsFirst: true }),
      undefined,
      false,
      { correlationId: 'corr-1', optimistic: true },
    );

    expect(result).toBe(created);
    expect(mockApi.createBudget).toHaveBeenCalledWith(
      expect.objectContaining({ receiptsFirst: true }),
      { correlationId: 'corr-1', optimistic: true },
    );
    expect(mockApi.selectBudget).not.toHaveBeenCalled();
  });

  it('selects the created budget when select=true', async () => {
    const created = makeBudget({ id: 'server-1' });
    mockApi.createBudget.mockResolvedValue(created);
    const service = new ApiBudgetService();

    const result = await service.saveBudget(makeBudget(), undefined, true);

    expect(result).toBe(created);
    expect(mockApi.selectBudget).toHaveBeenCalledWith(created);
  });

  it('returns undefined on update', async () => {
    const service = new ApiBudgetService();

    const result = await service.saveBudget(makeBudget({ id: 'existing-1' }));

    expect(result).toBeUndefined();
    expect(mockApi.updateBudget).toHaveBeenCalled();
    expect(mockApi.createBudget).not.toHaveBeenCalled();
  });
});
