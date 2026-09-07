import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

// Tiny observable shim (the useBetaFeature.test.ts precedent): vi.hoisted()
// factories cannot reference imports, so the bus is hand-rolled.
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
      listenerCount: () => listeners.size,
    },
  };
});

vi.mock('../features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { user$: userBus.asObservable() },
  }),
}));

import { useBetaFeatureState } from './useBetaFeatureState';

const userWithBeta = (beta?: string[]): User =>
  ({ id: 'u1', email: 'a@b.c', beta }) as unknown as User;

describe('useBetaFeatureState (support modal A2, S2 / R12)', () => {
  beforeEach(() => {
    userBus.next(null);
  });

  it('is unknown before any user has been emitted', () => {
    const { result } = renderHook(() => useBetaFeatureState('support'));
    expect(result.current).toBe('unknown');
  });

  it('is on once the hydrated user carries the flag', () => {
    userBus.next(userWithBeta(['support']));
    const { result } = renderHook(() => useBetaFeatureState('support'));
    expect(result.current).toBe('on');
  });

  it('is off, not unknown, once a user without the flag has hydrated', () => {
    userBus.next(userWithBeta(['new-charts']));
    const { result } = renderHook(() => useBetaFeatureState('support'));
    expect(result.current).toBe('off');
  });

  it('is off for a hydrated user with no beta array at all', () => {
    userBus.next(userWithBeta(undefined));
    const { result } = renderHook(() => useBetaFeatureState('support'));
    expect(result.current).toBe('off');
  });

  it('moves unknown -> on as the user hydrates, never through off', () => {
    const seen: string[] = [];
    const { result } = renderHook(() => {
      const state = useBetaFeatureState('support');
      seen.push(state);
      return state;
    });
    expect(result.current).toBe('unknown');

    act(() => userBus.next(userWithBeta(['support'])));
    expect(result.current).toBe('on');
    expect(seen).not.toContain('off');
  });

  it('returns to unknown on sign-out, so a stale on cannot survive an account switch', () => {
    userBus.next(userWithBeta(['support']));
    const { result } = renderHook(() => useBetaFeatureState('support'));
    expect(result.current).toBe('on');

    act(() => userBus.next(null));
    expect(result.current).toBe('unknown');

    act(() => userBus.next(userWithBeta([])));
    expect(result.current).toBe('off');
  });

  it('treats different feature names independently', () => {
    userBus.next(userWithBeta(['support']));
    const support = renderHook(() => useBetaFeatureState('support')).result;
    const charts = renderHook(() => useBetaFeatureState('new-charts')).result;
    expect(support.current).toBe('on');
    expect(charts.current).toBe('off');
  });

  it('unsubscribes on unmount', () => {
    const before = userBus.listenerCount();
    const { unmount } = renderHook(() => useBetaFeatureState('support'));
    expect(userBus.listenerCount()).toBe(before + 1);
    unmount();
    expect(userBus.listenerCount()).toBe(before);
  });
});
