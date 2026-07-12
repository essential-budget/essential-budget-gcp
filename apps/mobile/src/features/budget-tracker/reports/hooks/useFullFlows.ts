import { useEffect, useState } from 'react';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * Subscribes to the budget's full flows list (schedule-bearing) from
 * `budgetTrackerService.flows$` and returns the latest snapshot.
 *
 * Charts need this list to hydrate the parent flow for "Go to parent flow"
 * (passed into useFlowEventEditing) and, for the sunburst, for its own flow
 * lookups. The identical subscribe/cleanup effect used to be hand-copied into
 * every chart; this hook is the single owner so the wiring lives - and is
 * fixed - once. (ChartsPage already derives flows from its core combineLatest,
 * so it feeds that in directly rather than calling this hook.)
 */
export function useFullFlows(
  budgetTrackerService: IBudgetTrackerService,
): Flow[] {
  const [fullFlows, setFullFlows] = useState<Flow[]>([]);

  useEffect(() => {
    const subscription = budgetTrackerService.flows$.subscribe((flows) => {
      setFullFlows(flows || []);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return fullFlows;
}
