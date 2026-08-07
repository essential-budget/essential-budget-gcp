/**
 * useSelectedBudget - React hook for the currently selected budget's metadata.
 *
 * Subscribes to `budgetTrackerService.selectedBudget$` (a BehaviorSubject under
 * the hood, so the current value arrives synchronously on subscribe). Both
 * budget-entry paths hydrate it - full `selectBudget()` and the lightweight
 * `selectBudgetContext()` - so any component under TabsContainer can read
 * budget-level fields (name, currency, `receiptsFirst`, ...) without loading
 * anything itself.
 *
 * Returns null until a budget has been selected (and again after sign-out).
 */

import { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

export function useSelectedBudget(): Budget | null {
  const { budgetTrackerService } = useApp();
  const [budget, setBudget] = useState<Budget | null>(null);

  useEffect(() => {
    const subscription = budgetTrackerService.selectedBudget$.subscribe(
      (selected: Budget | null) => {
        setBudget(selected);
      },
    );

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return budget;
}
