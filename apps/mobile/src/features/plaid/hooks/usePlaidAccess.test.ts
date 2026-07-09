import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { Budget } from '@my-eb-app/shared';

// Tiny shim — vi.hoisted() factories can't reference imports. The fake
// subscription store feeds the real useSubscriptionInfo hook, which is how
// usePlaidAccess reads premium state since the ownership cleanup.
const { state, statusBus } = vi.hoisted(() => {
  type Listener = (value: unknown) => void;
  const listeners = new Set<Listener>();
  let value: unknown = null;
  return {
    state: { selectedBudget: undefined as unknown },
    statusBus: {
      next: (nextValue: unknown) => {
        value = nextValue;
        listeners.forEach((fn) => fn(nextValue));
      },
      getValue: () => value,
      asObservable: () => ({
        subscribe: (fn: Listener) => {
          listeners.add(fn);
          return { unsubscribe: () => listeners.delete(fn) };
        },
      }),
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ selectedBudget: state.selectedBudget }),
}));

vi.mock('@/core/features/subscription/services/SubscriptionService', () => ({
  subscriptionService: {
    getSubscriptionStatus: () => statusBus.asObservable(),
    getCurrentStatus: () => statusBus.getValue(),
  },
}));

import { usePlaidAccess } from './usePlaidAccess';

const budget = (plaid: boolean): Budget =>
  ({ id: 'b1', nm: 'B', cur: 'USD', plaid }) as unknown as Budget;

const premiumState = { tier: 'premium', status: 'active' };
const freeState = { tier: 'free', status: 'none' };

describe('usePlaidAccess', () => {
  beforeEach(() => {
    state.selectedBudget = undefined;
    statusBus.next(null);
  });

  describe('default (requireBudgetPlaid: true)', () => {
    it('returns canUsePlaid=true when premium AND budget has plaid', () => {
      statusBus.next(premiumState);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(true);
    });

    it('returns canUsePlaid=false when premium but budget lacks plaid', () => {
      statusBus.next(premiumState);
      state.selectedBudget = budget(false);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });

    it('returns canUsePlaid=false when no budget is selected', () => {
      statusBus.next(premiumState);
      state.selectedBudget = undefined;
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });

    it('returns canUsePlaid=false when not premium, even with plaid budget', () => {
      statusBus.next(freeState);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() => usePlaidAccess());
      expect(result.current.canUsePlaid).toBe(false);
    });
  });

  describe('requireBudgetPlaid: false', () => {
    it('returns canUsePlaid=true when premium, regardless of budget', () => {
      statusBus.next(premiumState);
      state.selectedBudget = undefined;
      const { result } = renderHook(() =>
        usePlaidAccess({ requireBudgetPlaid: false }),
      );
      expect(result.current.canUsePlaid).toBe(true);
    });

    it('still returns canUsePlaid=false when not premium', () => {
      statusBus.next(freeState);
      state.selectedBudget = budget(true);
      const { result } = renderHook(() =>
        usePlaidAccess({ requireBudgetPlaid: false }),
      );
      expect(result.current.canUsePlaid).toBe(false);
    });
  });

  it('reacts to mid-session subscription changes', () => {
    statusBus.next(freeState);
    state.selectedBudget = budget(true);
    const { result } = renderHook(() => usePlaidAccess());
    expect(result.current.canUsePlaid).toBe(false);

    act(() => {
      statusBus.next(premiumState);
    });
    expect(result.current.canUsePlaid).toBe(true);

    act(() => {
      statusBus.next(freeState);
    });
    expect(result.current.canUsePlaid).toBe(false);
  });
});
