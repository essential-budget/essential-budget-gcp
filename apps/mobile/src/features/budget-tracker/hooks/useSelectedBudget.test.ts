/**
 * useSelectedBudget: exposes the service's selectedBudget$ to components
 * (current value synchronously via BehaviorSubject, live updates after), and
 * unsubscribes on unmount so a later emission cannot update unmounted state.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

// vi.hoisted runs before imports, so the subject itself is created after the
// import statements and only the holder object is hoisted.
const h = vi.hoisted(() => ({ selectedBudgetSubject: null as any }));
h.selectedBudgetSubject = new BehaviorSubject<unknown>(null);
const selectedBudgetSubject =
  h.selectedBudgetSubject as BehaviorSubject<unknown>;

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: { selectedBudget$: h.selectedBudgetSubject },
  }),
}));

import { useSelectedBudget } from './useSelectedBudget';

const budget = (over: Partial<Budget> & { id: string }): Budget => ({
  nm: 'Budget',
  cur: 'USD',
  upd: '2026-08-06T00:00:00.000Z',
  ...over,
});

describe('useSelectedBudget', () => {
  it('returns the current budget immediately and follows later emissions', () => {
    selectedBudgetSubject.next(budget({ id: 'b1', receiptsFirst: true }));
    const { result } = renderHook(() => useSelectedBudget());
    expect(result.current?.id).toBe('b1');
    expect(result.current?.receiptsFirst).toBe(true);

    act(() => selectedBudgetSubject.next(budget({ id: 'b2' })));
    expect(result.current?.id).toBe('b2');
    expect(result.current?.receiptsFirst).toBeUndefined();

    act(() => selectedBudgetSubject.next(null));
    expect(result.current).toBeNull();
  });

  it('unsubscribes on unmount', () => {
    selectedBudgetSubject.next(null);
    const { unmount } = renderHook(() => useSelectedBudget());
    expect(selectedBudgetSubject.observed).toBe(true);
    unmount();
    expect(selectedBudgetSubject.observed).toBe(false);
  });
});
