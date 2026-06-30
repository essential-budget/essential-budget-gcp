import { useEffect, useState } from 'react';
import type { Item } from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * Subscribes to the budget's full items list (schedule-bearing) from
 * `budgetTrackerService.items$` and returns the latest snapshot.
 *
 * Charts need this list to hydrate the parent item for "Go to parent item"
 * (passed into useItemEventEditing) and, for the sunburst, for its own item
 * lookups. The identical subscribe/cleanup effect used to be hand-copied into
 * every chart; this hook is the single owner so the wiring lives - and is
 * fixed - once. (ChartsPage already derives items from its core combineLatest,
 * so it feeds that in directly rather than calling this hook.)
 */
export function useFullItems(
  budgetTrackerService: IBudgetTrackerService,
): Item[] {
  const [fullItems, setFullItems] = useState<Item[]>([]);

  useEffect(() => {
    const subscription = budgetTrackerService.items$.subscribe((items) => {
      setFullItems(items || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return fullItems;
}
