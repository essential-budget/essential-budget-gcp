/**
 * The budget update path filters its payload through an explicit whitelist
 * (`extractUpdateableFields`). That whitelist is the second place a record
 * version can be dropped, after BudgetEditModal, and dropping it silently
 * disables the backend's optimistic-lock check: budget.repository.update only
 * compares versions when `ver` arrives, so a stripped version turns a
 * concurrent edit back into a last-write-wins overwrite with no error.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

const { mockApi } = vi.hoisted(() => ({
  mockApi: {
    updateBudget: vi.fn(async (..._args: unknown[]) => undefined),
    createBudget: vi.fn(async (b: unknown) => b),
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
    id: 'bgt-1',
    nm: 'Family Budget',
    cur: 'USD',
    sort: 100,
    upd: '2026-05-01',
    thmId: null,
    icnSetId: null,
    ...overrides,
  } as unknown as Budget;
}

beforeEach(() => vi.clearAllMocks());

describe('ApiBudgetService - version passthrough on update', () => {
  it('forwards the version so the backend can reject a stale save', async () => {
    const service = new ApiBudgetService();

    await service.saveBudget(makeBudget({ ver: 4 } as Partial<Budget>));

    expect(mockApi.updateBudget).toHaveBeenCalledTimes(1);
    const [, updates] = mockApi.updateBudget.mock.calls[0] as [
      string,
      Partial<Budget>,
    ];
    expect(updates.ver).toBe(4);
  });

  it('omits the version when the caller did not supply one', async () => {
    const service = new ApiBudgetService();

    await service.saveBudget(makeBudget());

    const [, updates] = mockApi.updateBudget.mock.calls[0] as [
      string,
      Partial<Budget>,
    ];
    expect(updates).not.toHaveProperty('ver');
  });

  it('still forwards the editable fields alongside the version', async () => {
    const service = new ApiBudgetService();

    await service.saveBudget(
      makeBudget({
        ver: 4,
        nm: 'Household Budget',
        thmId: 'thm-1',
        icnSetId: 'icn-1',
      } as Partial<Budget>),
    );

    const [, updates] = mockApi.updateBudget.mock.calls[0] as [
      string,
      Partial<Budget>,
    ];
    expect(updates).toMatchObject({
      ver: 4,
      nm: 'Household Budget',
      thmId: 'thm-1',
      icnSetId: 'icn-1',
    });
  });
});
