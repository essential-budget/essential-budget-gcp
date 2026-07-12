/**
 * FlowEventState behavior: the occurrence-state pipeline renamed in the
 * flow-terminology slice 1.2 (calculate -> filter resolved -> running totals ->
 * planner headers), plus selection, optimistic move, clearing, and the
 * debounced entity-stream recalculation. These paths previously had no direct
 * unit test (only the emission-count and refetch-stability seams were pinned).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { BehaviorSubject, throwError } from 'rxjs';
import { PlannerHeaderType, DateUtils } from '@my-eb-app/shared';
import type {
  Account,
  Budget,
  Category,
  Flow,
  Schedule,
  FlowEvent,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import { FlowEventState } from './FlowEventState';

const FIXED_UPD = '2026-07-01T12:00:00.000Z';

function buildFixture() {
  const account: Account = {
    id: 'account-1',
    bgt: 'budget-1',
    nm: 'Checking',
    bal: 100000,
    sort: 1,
    upd: FIXED_UPD,
  } as Account;
  const category: Category = {
    id: 'category-1',
    bgt: 'budget-1',
    typ: 'E',
    nm: 'Bills',
    sort: 1,
    upd: FIXED_UPD,
  } as Category;
  const schedule: Schedule = {
    id: 'b7e6a1c2-0000-4000-8000-000000000001',
    amt: 5000,
    rep: false,
    on: DateUtils.toDateAtNoon(new Date()),
  } as Schedule;
  const item: Flow = {
    id: 'item-1',
    bgt: 'budget-1',
    nm: 'Electric Bill',
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: [schedule],
    upd: FIXED_UPD,
    account,
    category,
  } as Flow;
  return { account, category, schedule, item };
}

function makeState(overrides?: {
  getBudgetId?: () => string | null;
  isLoadingBudget?: () => boolean;
}) {
  const fixture = buildFixture();
  const selectedBudget$ = new BehaviorSubject<Budget | null>({
    id: 'budget-1',
  } as Budget);
  const accounts$ = new BehaviorSubject<Account[] | null>([fixture.account]);
  const categories$ = new BehaviorSubject<Category[] | null>([
    fixture.category,
  ]);
  const flows$ = new BehaviorSubject<Flow[] | null>([fixture.item]);
  const changes$ = new BehaviorSubject<FlowEventChange[] | null>([]);
  const state = new FlowEventState({
    selectedBudget$,
    accounts$,
    categories$,
    flows$,
    changes$,
    getBudgetId: overrides?.getBudgetId ?? (() => 'budget-1'),
    getHeaderType: () => PlannerHeaderType.Month,
    getForecastMonths: () => 6,
    isLoadingBudget: overrides?.isLoadingBudget ?? (() => false),
  });
  return { state, fixture, accounts$, categories$, flows$, changes$ };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('FlowEventState', () => {
  let disposer: (() => void) | undefined;
  afterEach(() => {
    disposer?.();
    disposer = undefined;
  });

  it('recalculateFlowEvents computes events and emits raw, non-resolved, and planner streams', async () => {
    const { state } = makeState();
    disposer = () => state.dispose();

    let raw: FlowEvent[] = [];
    let nonResolved: FlowEvent[] = [];
    let planner: unknown[] = [];
    state.flowEvents$.subscribe((events) => (raw = events));
    state.nonResolvedEvents$.subscribe((events) => (nonResolved = events));
    state.plannerEvents$.subscribe((events) => (planner = events));

    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);

    expect(raw.length).toBeGreaterThan(0);
    expect(raw[0].item.id).toBe('item-1');
    expect(state.getCurrentFlowEvents()).toEqual(raw);

    // Non-resolved events carry running totals computed from account balances.
    expect(nonResolved.length).toBe(raw.length);
    expect(nonResolved[0].totals).toEqual([
      { id: 'account-1', nm: 'Checking', bal: 100000 - 5000 },
    ]);

    // Planner events add at least one month header row.
    expect(planner.length).toBeGreaterThan(nonResolved.length);
    expect(
      (planner as Array<{ header?: boolean }>).some((e) => e.header === true),
    ).toBe(true);
    expect(state.getCurrentPlannerEvents()).toEqual(planner);
  });

  it('selectFlowEvent / getSelectedFlowEvent / clearSelectedFlowEvent manage the selection', async () => {
    const { state } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);

    const event = state.getCurrentFlowEvents()[0];
    let selected: FlowEvent | null = null;
    state.selectedFlowEvent$.subscribe((e) => (selected = e));

    state.selectFlowEvent(event);
    expect(selected).toBe(event);
    expect(state.getSelectedFlowEvent()).toBe(event);

    state.clearSelectedFlowEvent();
    expect(selected).toBeNull();
    expect(state.getSelectedFlowEvent()).toBeNull();
  });

  it('re-points the selection at the recalculated instance after a recalculation', async () => {
    const { state } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);

    const before = state.getCurrentFlowEvents()[0];
    state.selectFlowEvent(before);

    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    const after = state.getSelectedFlowEvent();

    expect(after).not.toBe(before); // new calculated instance
    expect(after?.item.id).toBe(before.item.id);
    expect(after?.pos).toBe(before.pos);
    expect(after?.schId).toBe(before.schId);
  });

  it('moveFlowEventOptimistic repositions the event with the new payOn date', async () => {
    const { state } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);

    const event = state.getCurrentFlowEvents()[0];
    const targetDate = DateUtils.addTime(
      DateUtils.toDateAtNoon(new Date()),
      7,
      'day' as Parameters<typeof DateUtils.addTime>[2],
    );

    state.moveFlowEventOptimistic(event.id, targetDate, null);

    const movedRaw = state
      .getCurrentFlowEvents()
      .find((e) => e.id === event.id);
    expect(movedRaw?.payOn).toEqual(targetDate);
    const movedPlanner = state
      .getCurrentPlannerEvents()
      .find((e) => !e.header && e.id === event.id) as FlowEvent | undefined;
    expect(movedPlanner?.payOn).toEqual(targetDate);
  });

  it('clearFlowEvents empties every stream and the selection', async () => {
    const { state } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    state.selectFlowEvent(state.getCurrentFlowEvents()[0]);

    state.clearFlowEvents();

    expect(state.getCurrentFlowEvents()).toEqual([]);
    expect(state.getCurrentPlannerEvents()).toEqual([]);
    expect(state.getSelectedFlowEvent()).toBeNull();
  });

  it('recalculates through the debounced entity subscription when data changes', async () => {
    const { state, fixture, flows$ } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    expect(state.getCurrentFlowEvents()[0].nm).toBe('Electric Bill');

    flows$.next([{ ...fixture.item, nm: 'Water Bill' }]);
    await wait(250); // > the 100ms debounce + calculation

    expect(state.getCurrentFlowEvents()[0].nm).toBe('Water Bill');
  });

  it('clears events through the debounced subscription when a stream goes empty', async () => {
    const { state, flows$ } = makeState();
    disposer = () => state.dispose();
    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    expect(state.getCurrentFlowEvents().length).toBeGreaterThan(0);

    flows$.next([]);
    await wait(250);

    expect(state.getCurrentFlowEvents()).toEqual([]);
  });

  it('resolves with cleared events when no budget is selected', async () => {
    const { state, fixture } = makeState();
    disposer = () => state.dispose();
    // Re-wire through a fresh state whose budget stream holds null.
    state.dispose();
    const selectedBudget$ = new BehaviorSubject<Budget | null>(null);
    const nullBudgetState = new FlowEventState({
      selectedBudget$,
      accounts$: new BehaviorSubject<Account[] | null>([fixture.account]),
      categories$: new BehaviorSubject<Category[] | null>([fixture.category]),
      flows$: new BehaviorSubject<Flow[] | null>([fixture.item]),
      changes$: new BehaviorSubject<FlowEventChange[] | null>([]),
      getBudgetId: () => null,
      getHeaderType: () => PlannerHeaderType.Month,
      getForecastMonths: () => 6,
      isLoadingBudget: () => false,
    });
    disposer = () => nullBudgetState.dispose();

    await nullBudgetState.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    expect(nullBudgetState.getCurrentFlowEvents()).toEqual([]);
  });

  it('rejects and clears when the budget stream errors', async () => {
    const { fixture } = makeState({ isLoadingBudget: () => true });
    const state = new FlowEventState({
      selectedBudget$: throwError(() => new Error('budget boom')),
      accounts$: new BehaviorSubject<Account[] | null>([fixture.account]),
      categories$: new BehaviorSubject<Category[] | null>([fixture.category]),
      flows$: new BehaviorSubject<Flow[] | null>([fixture.item]),
      changes$: new BehaviorSubject<FlowEventChange[] | null>([]),
      getBudgetId: () => 'budget-1',
      getHeaderType: () => PlannerHeaderType.Month,
      getForecastMonths: () => 6,
      isLoadingBudget: () => false,
    });
    disposer = () => state.dispose();

    await expect(
      state.recalculateFlowEvents(PlannerHeaderType.Month, 6),
    ).rejects.toThrow('budget boom');
    expect(state.getCurrentFlowEvents()).toEqual([]);
  });

  it('rejects and clears when an entity stream errors mid-calculation', async () => {
    const { fixture } = makeState();
    const state = new FlowEventState({
      selectedBudget$: new BehaviorSubject<Budget | null>({
        id: 'budget-1',
      } as Budget),
      accounts$: throwError(() => new Error('accounts boom')),
      categories$: new BehaviorSubject<Category[] | null>([fixture.category]),
      flows$: new BehaviorSubject<Flow[] | null>([fixture.item]),
      changes$: new BehaviorSubject<FlowEventChange[] | null>([]),
      getBudgetId: () => 'budget-1',
      getHeaderType: () => PlannerHeaderType.Month,
      getForecastMonths: () => 6,
      isLoadingBudget: () => false,
    });
    disposer = () => state.dispose();

    await expect(
      state.recalculateFlowEvents(PlannerHeaderType.Month, 6),
    ).rejects.toThrow('accounts boom');
    expect(state.getCurrentFlowEvents()).toEqual([]);
  });

  it('clears events when the collection wait times out (10s guard)', async () => {
    vi.useFakeTimers();
    try {
      const { fixture } = makeState();
      const state = new FlowEventState({
        selectedBudget$: new BehaviorSubject<Budget | null>({
          id: 'budget-1',
        } as Budget),
        // accounts never arrive: the combineLatest can only complete via the
        // 10s timeout fallback, which clears the streams instead of hanging.
        accounts$: new BehaviorSubject<Account[] | null>(null),
        categories$: new BehaviorSubject<Category[] | null>([fixture.category]),
        flows$: new BehaviorSubject<Flow[] | null>([fixture.item]),
        changes$: new BehaviorSubject<FlowEventChange[] | null>([]),
        getBudgetId: () => 'budget-1',
        getHeaderType: () => PlannerHeaderType.Month,
        getForecastMonths: () => 6,
        isLoadingBudget: () => false,
      });
      disposer = () => state.dispose();

      const pending = state.recalculateFlowEvents(PlannerHeaderType.Month, 6);
      await vi.advanceTimersByTimeAsync(10_001);
      await pending;

      expect(state.getCurrentFlowEvents()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discards a calculation whose budget changed mid-flight', async () => {
    const { state } = makeState({ getBudgetId: () => 'budget-OTHER' });
    disposer = () => state.dispose();

    await state.recalculateFlowEvents(PlannerHeaderType.Month, 6);

    // The calculated events were for budget-1 but the app moved on: discarded.
    expect(state.getCurrentFlowEvents()).toEqual([]);
  });
});
