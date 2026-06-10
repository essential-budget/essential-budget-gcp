import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// Mock Firebase
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

// Mock fetchWithAuth (used by useBudgetAnalysis internally)
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }),
  ),
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => `http://test${path}`,
}));

import {
  useReconciliation,
  type ReconciliationMode,
} from './useReconciliation';

describe('useReconciliation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const defaultConfig = {
    budgetId: 'budget-123',
    availableModes: ['auto-resolve', 'compare-budget'] as ReconciliationMode[],
    isLinkedPlaidBudget: false,
  };

  it('should initialize with first available mode', () => {
    const { result } = renderHook(() => useReconciliation(defaultConfig));
    expect(result.current.mode).toBe('auto-resolve');
  });

  it('should respect defaultMode', () => {
    const { result } = renderHook(() =>
      useReconciliation({ ...defaultConfig, defaultMode: 'compare-budget' }),
    );
    expect(result.current.mode).toBe('compare-budget');
  });

  it('should default transaction source to plaid when isLinkedPlaidBudget', () => {
    const { result } = renderHook(() =>
      useReconciliation({ ...defaultConfig, isLinkedPlaidBudget: true }),
    );
    expect(result.current.transactionSource).toBe('plaid');
  });

  it('should default transaction source to file when no Plaid data', () => {
    const { result } = renderHook(() => useReconciliation(defaultConfig));
    expect(result.current.transactionSource).toBe('file');
  });

  it('should allow mode switching', () => {
    const { result } = renderHook(() => useReconciliation(defaultConfig));

    act(() => {
      result.current.setMode('compare-budget');
    });
    expect(result.current.mode).toBe('compare-budget');

    act(() => {
      result.current.setMode('auto-resolve');
    });
    expect(result.current.mode).toBe('auto-resolve');
  });

  it('should allow transaction source switching', () => {
    const { result } = renderHook(() => useReconciliation(defaultConfig));

    act(() => {
      result.current.setTransactionSource('plaid');
    });
    expect(result.current.transactionSource).toBe('plaid');

    act(() => {
      result.current.setTransactionSource('file');
    });
    expect(result.current.transactionSource).toBe('file');
  });

  it('should reset to defaults', () => {
    const { result } = renderHook(() =>
      useReconciliation({
        ...defaultConfig,
        defaultMode: 'auto-resolve',
        isLinkedPlaidBudget: true,
      }),
    );

    // Change state
    act(() => {
      result.current.setMode('compare-budget');
      result.current.setTransactionSource('file');
    });
    expect(result.current.mode).toBe('compare-budget');
    expect(result.current.transactionSource).toBe('file');

    // Reset
    act(() => {
      result.current.reset();
    });
    expect(result.current.mode).toBe('auto-resolve');
    expect(result.current.transactionSource).toBe('plaid');
  });

  it('should expose analysis state from useBudgetAnalysis', () => {
    const { result } = renderHook(() => useReconciliation(defaultConfig));
    expect(result.current.analysis).toBeNull();
    expect(result.current.analysisLoading).toBe(false);
    expect(result.current.analysisError).toBeNull();
    expect(result.current.dataUnchanged).toBe(false);
  });

  it('should handle single available mode', () => {
    const { result } = renderHook(() =>
      useReconciliation({
        ...defaultConfig,
        availableModes: ['compare-budget'],
      }),
    );
    expect(result.current.mode).toBe('compare-budget');
  });
});
