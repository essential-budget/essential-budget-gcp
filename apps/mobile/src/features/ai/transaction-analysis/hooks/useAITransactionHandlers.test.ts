/**
 * useAITransactionHandlers: the AI copy-paste budget restore path. Slice 5.1
 * renamed the wire count key, so the success payload handed to
 * setBudgetCreationSuccess carries `flowCount` (read off the restore result).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAITransactionHandlers } from './useAITransactionHandlers';

const { pushMock, restoreMock, linkMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  restoreMock: vi.fn(),
  linkMock: vi.fn(async () => undefined),
}));

vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push: pushMock }),
}));

vi.mock('@/services/BackupRestoreService', () => ({
  BackupRestoreService: class {
    restoreAIGeneratedBudget = restoreMock;
  },
}));

vi.mock('@/features/plaid/utils/linkPlaidAccountsToBudget', () => ({
  linkPlaidAccountsToBudget: linkMock,
}));

const backup = {
  budget: { nm: 'AI Budget', cur: 'USD' },
  accounts: [],
  categories: [],
  flows: [],
} as never;

beforeEach(() => {
  pushMock.mockClear();
  restoreMock.mockReset();
  linkMock.mockClear();
});

describe('useAITransactionHandlers (budget mode)', () => {
  it('hands the flowCount success payload to setBudgetCreationSuccess and navigates', async () => {
    restoreMock.mockResolvedValue({
      success: true,
      budgetId: 'b-1',
      flowCount: 4,
      accountCount: 2,
      categoryCount: 3,
    });
    const setBudgetCreationSuccess = vi.fn();
    const { result } = renderHook(() =>
      useAITransactionHandlers({
        mode: 'budget',
        budgetTrackerService: {},
        setBudgetCreationSuccess,
      }),
    );

    await act(async () => {
      await result.current.handleTransactionsAnalyzed(backup);
    });

    expect(setBudgetCreationSuccess).toHaveBeenCalledWith({
      budgetName: 'AI Budget',
      flowCount: 4,
      categoryCount: 3,
      accountCount: 2,
      budgetId: 'b-1',
    });
    expect(pushMock).toHaveBeenCalledWith('/tracker/budgets');
  });

  it('surfaces restore validation errors instead of navigating', async () => {
    restoreMock.mockResolvedValue({
      success: false,
      budgetId: '',
      flowCount: 0,
      accountCount: 0,
      categoryCount: 0,
      errors: ['flows: Required'],
    });
    const { result } = renderHook(() =>
      useAITransactionHandlers({
        mode: 'budget',
        budgetTrackerService: {},
        setBudgetCreationSuccess: vi.fn(),
      }),
    );

    await act(async () => {
      await result.current.handleTransactionsAnalyzed(backup);
    });

    expect(result.current.validationErrors).toEqual(['flows: Required']);
    expect(result.current.error).toBe('Backup validation failed');
    expect(pushMock).not.toHaveBeenCalled();
  });
});
