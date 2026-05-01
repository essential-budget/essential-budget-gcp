import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { formatBulkResolveError } from './useTransactionResolver';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn().mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const { mockFetchWithAuth, mockToast } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
  mockToast: {
    presentSuccess: vi.fn(),
    presentWarning: vi.fn(),
    presentError: vi.fn(),
    presentApiError: vi.fn(),
    guardOffline: vi.fn().mockReturnValue(false),
  },
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (p: string) => `https://api.test${p}`,
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: {
      getCurrentBudgetId: () => 'bdc6b451-4ff8-4806-a275-5c86d16f0473',
      items$: { pipe: () => ({ toPromise: async () => [] }) },
      saveItem: vi.fn(),
    },
  }),
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => mockToast,
}));

import { useTransactionResolver } from './useTransactionResolver';

describe('formatBulkResolveError', () => {
  it('maps already_resolved to a "already resolved" message', () => {
    expect(formatBulkResolveError('already_resolved')).toBe(
      'Some transactions were already resolved — refreshing.',
    );
  });

  it('maps reference_not_found to a missing-item message', () => {
    expect(formatBulkResolveError('reference_not_found')).toBe(
      "Some transactions referenced an item that's no longer there.",
    );
  });

  it('maps concurrent_update to a retry message', () => {
    expect(formatBulkResolveError('concurrent_update')).toBe(
      'Another change happened first — please retry.',
    );
  });

  it('falls back to a generic message for transaction_failed', () => {
    expect(formatBulkResolveError('transaction_failed')).toBe(
      "We couldn't process those transactions.",
    );
  });

  it('falls back to a generic message for unknown codes', () => {
    expect(formatBulkResolveError('totally_made_up_code')).toBe(
      "We couldn't process those transactions.",
    );
  });

  it('falls back to a generic message when code is undefined', () => {
    expect(formatBulkResolveError(undefined)).toBe(
      "We couldn't process those transactions.",
    );
  });

  it('never leaks raw postgres constraint names', () => {
    // Defense-in-depth: even if the backend regresses and sends the raw message,
    // the frontend must not display it. Unknown codes must hit the generic copy.
    const constraintLeak = 'duplicate key value violates unique constraint "transactions_active_budget_id_item_id_position_date_amount__key"';
    const result = formatBulkResolveError(constraintLeak);
    expect(result).not.toContain('transactions_active');
    expect(result).not.toContain('constraint');
    expect(result).toBe("We couldn't process those transactions.");
  });
});

describe('useTransactionResolver.resolveItems — throw on full failure (P2.9)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const ITEM_ID = '019d84df-aefd-748d-89ea-294552649365';
  const SCHEDULE_ID = '019d84df-af13-7c9e-bdb1-4cea81a8e5dc';

  const makeMatch = () => ({
    itemId: ITEM_ID,
    scheduleId: SCHEDULE_ID,
    eventPos: 1,
    confidence: 90,
    matchReason: 'exact_name' as const,
    isTracking: false,
    transaction: {
      date: '2026-04-20',
      description: 'Walmart',
      amount: -16572,
      hash: 'h1',
    },
  });

  const makeItemEvent = () => ({
    item: { id: ITEM_ID },
    pos: 1,
    schId: SCHEDULE_ID,
    payOn: '2026-04-20',
  } as any);

  it('throws when every selected match fails so the caller can skip the fake-resolve increment', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: false,
        resolvedCount: 0,
        transactionsAddedCount: 0,
        failedCount: 1,
        failures: [{ itemId: 'item-1', eventPos: 1, error: 'already_resolved' }],
      }),
    });

    const { result } = renderHook(() => useTransactionResolver());

    await act(async () => {
      await expect(
        result.current.resolveItems([makeMatch()], [makeItemEvent()]),
      ).rejects.toThrow(/already resolved/i);
    });

    // Toast still fires so the user knows what happened.
    expect(mockToast.presentError).toHaveBeenCalled();
  });

  it('does not throw on partial success — caller handles per-match accounting itself', async () => {
    mockFetchWithAuth.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        resolvedCount: 1,
        transactionsAddedCount: 1,
        failedCount: 0,
        failures: [],
      }),
    });

    const { result } = renderHook(() => useTransactionResolver());

    await act(async () => {
      const res = await result.current.resolveItems([makeMatch()], [makeItemEvent()]);
      expect(res.successCount).toBe(1);
      expect(res.errorCount).toBe(0);
    });

    expect(mockToast.presentSuccess).toHaveBeenCalled();
  });
});
