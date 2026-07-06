import { describe, it, expect, afterEach } from 'vitest';
import { BehaviorSubject } from 'rxjs';
import { PlannerHeaderType } from '@my-eb-app/shared';
import type {
  Account,
  Budget,
  Category,
  Item,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import { ItemEventState } from './ItemEventState';

/**
 * getEntityEmissionCount() is the signal BudgetTrackerService.loadBudgetData
 * uses to skip a redundant recalculation on a same-data refetch (S3). It must
 * bump exactly once per entity-stream emission. `isLoadingBudget: () => true`
 * keeps the reactive recalculation inert so these tests isolate the counter.
 */
function makeState() {
  const accounts$ = new BehaviorSubject<Account[] | null>(null);
  const categories$ = new BehaviorSubject<Category[] | null>(null);
  const items$ = new BehaviorSubject<Item[] | null>(null);
  const changes$ = new BehaviorSubject<ItemEventChange[] | null>(null);
  const selectedBudget$ = new BehaviorSubject<Budget | null>(null);
  const state = new ItemEventState({
    selectedBudget$,
    accounts$,
    categories$,
    items$,
    changes$,
    getBudgetId: () => 'b1',
    getHeaderType: () => PlannerHeaderType.PayPeriod,
    getForecastMonths: () => 6,
    isLoadingBudget: () => true,
  });
  return { state, accounts$, categories$, items$, changes$ };
}

describe('ItemEventState.getEntityEmissionCount', () => {
  let disposer: (() => void) | undefined;
  afterEach(() => {
    disposer?.();
    disposer = undefined;
  });

  it('bumps once per entity-stream emission and is otherwise stable', () => {
    const { state, items$, accounts$ } = makeState();
    disposer = () => state.dispose();

    // combineLatest emits an initial value once all four sources have one
    // (BehaviorSubjects start with null), so the count is already > 0.
    const initial = state.getEntityEmissionCount();
    expect(initial).toBeGreaterThan(0);

    // Reading again without any emission does not change it.
    expect(state.getEntityEmissionCount()).toBe(initial);

    items$.next([{ id: 'i1' } as Item]);
    expect(state.getEntityEmissionCount()).toBe(initial + 1);

    accounts$.next([{ id: 'a1' } as Account]);
    expect(state.getEntityEmissionCount()).toBe(initial + 2);

    // A second, distinct emission on the same stream bumps again.
    items$.next([{ id: 'i2' } as Item]);
    expect(state.getEntityEmissionCount()).toBe(initial + 3);
  });
});
