import { describe, it, expect, vi } from 'vitest';
import { BehaviorSubject, firstValueFrom } from 'rxjs';
import type { Budget } from '@my-eb-app/shared';
import { BudgetPermissionState } from './BudgetPermissionState';

// Regression guards for the hydration path added with the budget-entry
// bootstrap. The key contract: when the bootstrap payload includes the
// permission, the reactive `selectedBudget$` subscription must NOT fire a
// separate getBudgetPermission() request for that same budget. That is what
// makes "one request on entry" actually one request, instead of N+1.

function makeBudget(id: string): Budget {
  // Only fields the state manager reads; the rest is ignored.
  return { id, nm: `Budget ${id}` } as unknown as Budget;
}

describe('BudgetPermissionState hydration', () => {
  it('skips the reactive fetch when permission was hydrated for the emitted budget', async () => {
    const selectedBudget$ = new BehaviorSubject<Budget | null>(null);
    const getBudgetPermission = vi.fn().mockResolvedValue('view');

    const state = new BudgetPermissionState({
      selectedBudget$,
      getBudgetPermission,
    });

    state.hydratePermission('budget-A', 'edit');
    selectedBudget$.next(makeBudget('budget-A'));

    // Give the async subscription body a chance to run if it were going to.
    await Promise.resolve();
    await Promise.resolve();

    expect(getBudgetPermission).not.toHaveBeenCalled();
    expect(await firstValueFrom(state.permission$)).toBe('edit');

    state.dispose();
  });

  it('falls back to a fetch when no hydration is present for the emitted budget', async () => {
    const selectedBudget$ = new BehaviorSubject<Budget | null>(null);
    const getBudgetPermission = vi.fn().mockResolvedValue('view');

    const state = new BudgetPermissionState({
      selectedBudget$,
      getBudgetPermission,
    });

    selectedBudget$.next(makeBudget('budget-B'));

    // Wait for the async subscription to resolve.
    await vi.waitFor(() =>
      expect(getBudgetPermission).toHaveBeenCalledWith('budget-B'),
    );
    expect(await firstValueFrom(state.permission$)).toBe('view');

    state.dispose();
  });

  it('does not reuse a stale hydration after switching to a different budget', async () => {
    const selectedBudget$ = new BehaviorSubject<Budget | null>(null);
    const getBudgetPermission = vi.fn().mockResolvedValue('view');

    const state = new BudgetPermissionState({
      selectedBudget$,
      getBudgetPermission,
    });

    // Hydrate for A, then emit for B. The hydrate for A must NOT be applied
    // to B — otherwise a user with different permission on B would briefly
    // see the wrong permission-gated UI.
    state.hydratePermission('budget-A', 'edit');
    selectedBudget$.next(makeBudget('budget-B'));

    await vi.waitFor(() =>
      expect(getBudgetPermission).toHaveBeenCalledWith('budget-B'),
    );
    expect(getBudgetPermission).not.toHaveBeenCalledWith('budget-A');

    state.dispose();
  });
});
