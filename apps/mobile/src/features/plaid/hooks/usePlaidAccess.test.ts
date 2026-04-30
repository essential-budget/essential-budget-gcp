import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Budget } from '@my-eb-app/shared';

// Tiny shim — vi.hoisted() factories can't reference imports
const { state, statusBus, isPremiumMock } = vi.hoisted(() => {
  type Listener = (value: unknown) => void;
  const listeners = new Set<Listener>();
  return {
    state: { selectedBudget: undefined as unknown },
    statusBus: {
      next: (value: unknown) => listeners.forEach((fn) => fn(value)),
      asObservable: () => ({
        subscribe: (fn: Listener) => {
          listeners.add(fn);
          return { unsubscribe: () => listeners.delete(fn) };
        },
      }),
    },
    isPremiumMock: vi.fn<() => boolean>(),
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ selectedBudget: state.selectedBudget }),
}));

vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: {
    isPremium: () => isPremiumMock(),
    getSubscriptionStatus: () => statusBus.asObservable(),
  },
}));

import { usePlaidAccess } from './usePlaidAccess';

const budget = (plaid: boolean): Budget =>
  ({ id: 'b1', nm: 'B', cur: 'USD', plaid }) as unknown as Budget;

describe('usePlaidAccess', () => {
  beforeEach(() => {
    state.selectedBudget = undefined;
    isPremiumMock.mockReset();
  });

  describe('default (requireBudgetPlaid: true)', () => {
    it('returns canUsePlaid=true when premium AND budget has plaid', () => {
      isPremiumMock.mockReturnValue(true);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(true);
    });

    it('returns canUsePlaid=false when premium but budget lacks plaid', () => {
      isPremiumMock.mockReturnValue(true);
      state.selectedBudget = budget(false);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });

    it('returns canUsePlaid=false when no budget is selected', () => {
      isPremiumMock.mockReturnValue(true);
      state.selectedBudget = undefined;
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });

    it('returns canUsePlaid=false when not premium, even with plaid budget', () => {
      isPremiumMock.mockReturnValue(false);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });
  });

  describe('requireBudgetPlaid: false', () => {
    it('returns canUsePlaid=true when premium, regardless of budget', () => {
      isPremiumMock.mockReturnValue(true);
      state.selectedBudget = undefined;
      const { result } = renderHook(() =>
        usePlaidAccess({ requireBudgetPlaid: false }),
      );
      expect(result.current.canUsePlaid).toBe(true);
    });

    it('still returns canUsePlaid=false when not premium', () => {
      isPremiumMock.mockReturnValue(false);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() =>
        usePlaidAccess({ requireBudgetPlaid: false }),
      );
      expect(result.current.canUsePlaid).toBe(false);
    });
  });

  it('reacts to mid-session subscription changes', () => {
    isPremiumMock.mockReturnValue(false);
    state.selectedBudget = budget(true);
    const { result } = renderHook(() => usePlaidAccess());
    expect(result.current.canUsePlaid).toBe(false);

    act(() => {
      isPremiumMock.mockReturnValue(true);
      statusBus.next({ tier: 'premium' });
    });
    expect(result.current.canUsePlaid).toBe(true);

    act(() => {
      isPremiumMock.mockReturnValue(false);
      statusBus.next({ tier: 'free' });
    });
    expect(result.current.canUsePlaid).toBe(false);
  });
});
