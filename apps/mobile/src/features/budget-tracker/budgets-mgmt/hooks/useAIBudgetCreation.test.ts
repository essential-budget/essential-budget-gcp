/**
 * useAIBudgetCreation loading copy (flow-terminology slice 2.2): while the AI
 * builds a budget, the progress message says it creates categories and
 * recurring FLOWS (the budget parent renamed).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const { mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useHistory: () => ({ push: vi.fn() }),
}));
vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { loadBudgets: vi.fn(), selectBudget: vi.fn() },
    setBudgetCreationSuccess: vi.fn(),
  }),
}));
vi.mock('@/config/api', () => ({ buildApiUrl: (p: string) => p }));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));
vi.mock('@/utils/aiDebugLogger', () => ({
  logAIRequest: vi.fn(),
  logError: vi.fn(),
  logAIResponse: vi.fn(),
  logValidationSuccess: vi.fn(),
  logBudgetCreation: vi.fn(),
}));
vi.mock('@/features/plaid', () => ({
  convertPlaidTransactions: vi.fn(() => []),
  buildPlaidFileHandlingState: vi.fn(() => ({ transactionText: '' })),
}));

import { useAIBudgetCreation } from './useAIBudgetCreation';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('useAIBudgetCreation', () => {
  it('reports Flow-worded progress while the AI request is in flight', async () => {
    // Keep the AI request pending so the progress message stays visible.
    mockFetchWithAuth.mockReturnValue(new Promise(() => undefined));

    const { result } = renderHook(() => useAIBudgetCreation());

    act(() => {
      void result.current.createBudget(
        'My Budget',
        'USD',
        null,
        null,
        [{ accountName: 'Checking', content: 'csv,data' }],
        '2026-07-10T12:00:00.000Z',
      );
    });

    await waitFor(() =>
      expect(result.current.aiLoadingMessage).toBe(
        'Processing with AI to create categories and recurring flows...',
      ),
    );
    expect(result.current.aiLoading).toBe(true);
    expect(result.current.aiLoadingMessage).not.toMatch(/recurring items/);
  });
});
