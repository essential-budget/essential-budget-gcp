import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

// Tiny observable shim — vi.hoisted() factories can't reference imports
const { userBus } = vi.hoisted(() => {
  type Listener = (value: User | null) => void;
  const listeners = new Set<Listener>();
  let current: User | null = null;
  return {
    userBus: {
      next: (value: User | null) => {
        current = value;
        listeners.forEach((fn) => fn(value));
      },
      asObservable: () => ({
        subscribe: (fn: Listener) => {
          listeners.add(fn);
          fn(current);
          return { unsubscribe: () => listeners.delete(fn) };
        },
      }),
    },
  };
});

vi.mock('../features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { user$: userBus.asObservable() },
  }),
}));

import { useBetaFeature } from './useBetaFeature';

const userWithBeta = (beta?: string[]): User =>
  ({ id: 'u1', email: 'a@b.c', beta }) as unknown as User;

describe('useBetaFeature', () => {
  beforeEach(() => {
    userBus.next(null);
  });

  it('returns false when no user is loaded', () => {
    const { result } = renderHook(() => useBetaFeature('plaid'));
    expect(result.current).toBe(false);
  });

  it('returns false when user has no beta array', () => {
    userBus.next(userWithBeta(undefined));
    const { result } = renderHook(() => useBetaFeature('plaid'));
    expect(result.current).toBe(false);
  });

  it('returns false when feature is not in beta array', () => {
    userBus.next(userWithBeta(['new-charts']));
    const { result } = renderHook(() => useBetaFeature('plaid'));
    expect(result.current).toBe(false);
  });

  it('returns true when feature is in beta array', () => {
    userBus.next(userWithBeta(['plaid', 'new-charts']));
    const { result } = renderHook(() => useBetaFeature('plaid'));
    expect(result.current).toBe(true);
  });

  it('re-evaluates when user changes mid-session', () => {
    const { result } = renderHook(() => useBetaFeature('plaid'));
    expect(result.current).toBe(false);

    act(() => userBus.next(userWithBeta(['plaid'])));
    expect(result.current).toBe(true);

    act(() => userBus.next(userWithBeta([])));
    expect(result.current).toBe(false);
  });

  it('treats different feature names independently', () => {
    userBus.next(userWithBeta(['plaid']));
    const plaid = renderHook(() => useBetaFeature('plaid')).result;
    const charts = renderHook(() => useBetaFeature('new-charts')).result;
    expect(plaid.current).toBe(true);
    expect(charts.current).toBe(false);
  });
});
