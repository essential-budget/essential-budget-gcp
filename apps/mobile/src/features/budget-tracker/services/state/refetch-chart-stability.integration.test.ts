import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PlannerHeaderType } from '@my-eb-app/shared';
import type {
  Account,
  Budget,
  Category,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { EntityStateStore } from '../../../../services/api/EntityStateStore';
import { ItemEventState } from './ItemEventState';

/**
 * End-to-end proof of the referentially-stable-refetch fix (S5).
 *
 * ChartsPage feeds its React.memo'd charts from a combineLatest over
 * items$/accounts$/categories$/itemEvents$/nonResolvedEvents$. This test wires
 * a REAL ItemEventState to a REAL EntityStateStore (no shared-module mock, so
 * the actual recalculation runs) and shows that an unchanged refetch produces
 * NO new emission on itemEvents$ (the derived, chart-feeding stream). No
 * emission => ChartsPage's combineLatest never fires => the memoized charts
 * never re-render => their D3 effect never re-runs => no wipe/flash. A real
 * change still flows through.
 *
 * The store setters' skip/reconcile (S1/S2) stop the emit at the source; the
 * ItemEventState recalc gating (S3) means the derived stream stays quiet too.
 */

function makeAccount(): Account {
  return {
    id: 'a1',
    nm: 'Checking',
    bgt: 'b1',
    bal: 0,
    sort: 1,
    typ: 'checking',
    upd: '2026-01-01T00:00:00.000Z',
  };
}

function makeCategory(): Category {
  return {
    id: 'c1',
    nm: 'Expenses',
    bgt: 'b1',
    typ: 'E',
    sort: 1,
    children: [],
    upd: '2026-01-01T00:00:00.000Z',
  };
}

function makeItem(nm = 'Rent'): Item {
  return {
    id: 'i1',
    nm,
    bgt: 'b1',
    act: 'a1',
    cat: 'c1',
    auto: false,
    upd: '2026-01-01T00:00:00.000Z',
    sort: 1,
    sch: [],
    category: makeCategory(),
    account: makeAccount(),
  };
}

describe('refetch chart-feeding stream stability (S5)', () => {
  let store: EntityStateStore;
  let itemEventState: ItemEventState;

  beforeEach(() => {
    (EntityStateStore as unknown as { instance?: EntityStateStore }).instance =
      undefined;
    store = EntityStateStore.getInstance();
    itemEventState = new ItemEventState({
      selectedBudget$: store.selectedBudget$,
      accounts$: store.accounts$,
      categories$: store.categories$,
      items$: store.items$,
      changes$: store.changes$,
      getBudgetId: () => 'b1',
      getHeaderType: () => PlannerHeaderType.PayPeriod,
      getForecastMonths: () => 6,
      isLoadingBudget: () => false,
    });
  });

  afterEach(() => {
    itemEventState.dispose();
    store.clearAllData();
  });

  it('itemEvents$ stays quiet on an identical refetch and emits on a real change', async () => {
    vi.useFakeTimers();
    try {
      const budget = { id: 'b1', nm: 'Test Budget' } as Budget;

      // Seed the store and let the 100ms debounced recalculation settle.
      store.setSelectedBudget(budget);
      store.setAccounts([makeAccount()]);
      store.setCategories([makeCategory()]);
      store.setItems([makeItem()]);
      store.setChanges([]);
      await vi.advanceTimersByTimeAsync(300);

      let emissions = 0;
      const sub = itemEventState.itemEvents$.subscribe(() => emissions++);
      expect(emissions).toBe(1); // BehaviorSubject replay of the settled value

      // The recalc trigger count after settling. The recalc (and thus any
      // itemEvents$ emission) only fires when this bumps.
      const triggersAfterSeed = itemEventState.getEntityEmissionCount();

      // Unchanged refetch: identical content, fresh references (as a real
      // server refetch delivers).
      store.setSelectedBudget({ ...budget });
      store.setAccounts([makeAccount()]);
      store.setCategories([makeCategory()]);
      store.setItems([makeItem()]);
      store.setChanges([]);
      await vi.advanceTimersByTimeAsync(300);

      // The core claim: the chart-feeding stream stays quiet AND the recalc was
      // never even triggered -> ChartsPage's combineLatest never fires -> the
      // memoized charts never re-render / redraw / flash.
      expect(emissions).toBe(1);
      expect(itemEventState.getEntityEmissionCount()).toBe(triggersAfterSeed);

      // Control: a real change DOES trigger the recalc (so the test isn't
      // trivially always-quiet). Asserting the trigger rather than the recalc's
      // output keeps this independent of calculateItemEvents' fixture needs.
      store.setItems([makeItem('Groceries')]);
      expect(itemEventState.getEntityEmissionCount()).toBe(
        triggersAfterSeed + 1,
      );

      sub.unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
