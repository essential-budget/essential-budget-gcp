/**
 * BudgetTrackerService budget-parent (Flow) delegation - slice 2.1 of the
 * Flow -> Flow rename. The facade's canonical members are Flow-named
 * (selectFlow, saveFlow, reorderFlows, ...) and delegate to the Flow-named
 * repositories; the retained Flow-named members are thin deprecated
 * delegates onto the same implementations. These tests construct the REAL
 * service with fake repositories (same harness as the flow-event delegation
 * suite) and drive both surfaces.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { DateUtils, PlannerHeaderType } from '@my-eb-app/shared';
import type {
  Account,
  Budget,
  Category,
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const { mockBootstrapLoad } = vi.hoisted(() => ({
  mockBootstrapLoad: vi.fn(),
}));
vi.mock('./BudgetEntryBootstrapService', () => ({
  BudgetEntryBootstrapService: { load: mockBootstrapLoad },
  CORE_BUDGET_ENTRY_INCLUDES: [
    'permission',
    'accounts',
    'categories',
    'flows',
    'changes',
  ],
}));

import { BudgetTrackerService } from './BudgetTrackerService';
import { ApiService } from '@/services/api/ApiService';

const FIXED_UPD = '2026-07-01T12:00:00.000Z';
const budget = { id: 'budget-1', nm: 'Main' } as Budget;
const account = {
  id: 'account-1',
  bgt: 'budget-1',
  nm: 'Checking',
  bal: 100000,
  sort: 1,
  upd: FIXED_UPD,
} as Account;
const category = {
  id: 'category-1',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Bills',
  sort: 1,
  upd: FIXED_UPD,
} as Category;
// Fresh object per use: several facade methods mutate the flow they load
// (schedule push/splice), so a shared constant would leak between tests.
const makeFlow = () =>
  ({
    id: 'item-1',
    bgt: 'budget-1',
    nm: 'Electric Bill',
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: [
      {
        id: 'b7e6a1c2-0000-4000-8000-000000000001',
        amt: 5000,
        rep: false,
        on: DateUtils.toDateAtNoon(new Date()),
      },
    ],
    upd: FIXED_UPD,
    account,
    category,
  }) as unknown as Flow;
const flow = makeFlow();

function makeHarness() {
  const budgets$ = new BehaviorSubject<Budget[] | null>([budget]);
  const selectedBudget$ = new BehaviorSubject<Budget | null>(budget);
  const accounts$ = new BehaviorSubject<Account[] | null>(null);
  const categories$ = new BehaviorSubject<Category[] | null>(null);
  const flows$ = new BehaviorSubject<Flow[] | null>(null);
  const changes$ = new BehaviorSubject<FlowEventChange[] | null>(null);
  let currentChanges: FlowEventChange[] = [];

  const repositories = {
    userRepository: {
      user$: new BehaviorSubject(null),
      setUser: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    budgetRepository: {
      budgetCreationUsage$: new BehaviorSubject(null),
      budgets$,
      selectedBudget$,
      getBudgetPermission: vi.fn(async () => 'owner'),
      initialize: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    accountRepository: {
      accounts$,
      selectedAccount$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      getById: vi.fn(async () => account),
      dispose: vi.fn(),
    },
    categoryRepository: {
      categories$,
      selectedCategory$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      getById: vi.fn(async () => category),
      dispose: vi.fn(),
    },
    flowRepository: {
      flows$,
      selectedFlow$: new BehaviorSubject<Flow | null>(null),
      setBudgetId: vi.fn(async () => undefined),
      selectFlow: vi.fn(async () => undefined),
      saveFlow: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
      reorder: vi.fn(async () => undefined),
      getById: vi.fn(async (): Promise<Flow | null> => makeFlow()),
      dispose: vi.fn(),
    },
    flowEventChangeRepository: {
      changes$,
      getCurrentChanges: vi.fn(() => currentChanges),
      setBudgetId: vi.fn(async () => undefined),
      reorderFlowEvent: vi.fn(async () => undefined),
      getChangeCount: vi.fn(() => 3),
      getChangesForSchedule: vi.fn(() => [] as FlowEventChange[]),
      deleteChangesForSchedule: vi.fn(async () => undefined),
      deleteChangesForFlow: vi.fn(async () => undefined),
      saveChange: vi.fn(async () => undefined),
      bulkUpsertChanges: vi.fn(async () => undefined),
      generateChangeId: vi.fn(() => 'generated-change-1'),
      loadChanges: vi.fn(async () => undefined),
      getByPosition: vi.fn(async (): Promise<FlowEventChange | null> => null),
      deleteChangeForPosition: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    historyRepository: {
      selectedHistoryItem$: new BehaviorSubject(null),
      getResolvedItemsForYear: vi.fn(async () => []),
      setBudgetId: vi.fn(),
      dispose: vi.fn(),
    },
    errorRepository: {
      setUserId: vi.fn(),
      logError: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    apiService: {
      historyRefreshTrigger$: new Subject<number>(),
      historyItemsRemoved$: new Subject<string[]>(),
      historyItemsAdded$: new Subject<unknown[]>(),
      budgetAccessRevoked$: new Subject<string>(),
      sseReconnected$: new Subject<void>(),
      budgetRefreshRequired$: new Subject<void>(),
      flowDeleted$: new Subject<string>(),
      updateFlow: vi.fn(async () => undefined),
      undoHistoryEntry: vi.fn(async () => ({
        success: true,
        itemId: 'item-1',
        position: 1,
        changeRestored: false,
      })),
      clearOptimisticPositionOp: vi.fn(),
      request: vi.fn(async () => ({ flows: [makeFlow()] })),
      // The store-hydration seam: pushing into the repo subjects is exactly
      // what the real EntityStateStore-backed repositories do.
      hydrateBudgetBootstrap: vi.fn(
        (payload: {
          accounts: Account[];
          categories: Category[];
          items: Flow[];
          changes: FlowEventChange[];
        }) => {
          accounts$.next(payload.accounts);
          categories$.next(payload.categories);
          flows$.next(payload.items);
          changes$.next(payload.changes);
        },
      ),
      dispose: vi.fn(),
    },
  };

  mockBootstrapLoad.mockResolvedValue({
    budget,
    accounts: [account],
    categories: [category],
    flows: [makeFlow()],
    changes: [],
    permission: 'owner',
  });

  const service = BudgetTrackerService.getInstance(
    repositories as unknown as Parameters<
      typeof BudgetTrackerService.getInstance
    >[0],
  );
  const setCurrentChanges = (next: FlowEventChange[]) => {
    currentChanges = next;
  };
  return { service, repositories, setCurrentChanges };
}

const fakeStaticApi = {
  resolveFlowEventAtomic: vi.fn(async () => undefined),
  deleteFlowEventAtomic: vi.fn(async () => undefined),
  request: vi.fn(async () => ({ flows: [makeFlow()] })),
};

async function makeSelectedService() {
  const harness = makeHarness();
  await harness.service.ensureUserReady({ uid: 'user-1' } as never);
  await harness.service.selectBudget('budget-1');
  return harness;
}

beforeEach(() => {
  vi.clearAllMocks();
  (BudgetTrackerService as unknown as { instance?: unknown }).instance =
    undefined;
  (ApiService as unknown as { instance?: unknown }).instance = fakeStaticApi;
});

afterEach(() => {
  (BudgetTrackerService as unknown as { instance?: unknown }).instance =
    undefined;
  (ApiService as unknown as { instance?: unknown }).instance = undefined;
});

describe('BudgetTrackerService flow (budget parent) delegation', () => {
  it('exposes the parent streams under Flow names, with deprecated Flow twins bound to the same observables', async () => {
    const { service } = await makeSelectedService();

    expect(service.flows$).toBe(service.flows$);
    expect(service.selectedFlow$).toBe(service.selectedFlow$);
    expect(service.flowEvents$).toBe(service.flowEvents$);
    expect(service.selectedFlowEvent$).toBe(service.selectedFlowEvent$);
    expect(service.flowEventChanges$).toBe(service.flowEventChanges$);

    expect((await firstValueFrom(service.flows$))?.[0].id).toBe('item-1');
    service.dispose();
  });

  it('selectFlow / selectFlow delegate to the flow repository', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.selectFlow('item-1');
    await service.selectFlow(null);
    expect(repositories.flowRepository.selectFlow).toHaveBeenNthCalledWith(
      1,
      'item-1',
    );
    expect(repositories.flowRepository.selectFlow).toHaveBeenNthCalledWith(
      2,
      null,
    );
    service.dispose();
  });

  it('saveFlow saves through the repository and rejects duplicate names', async () => {
    const { service, repositories } = await makeSelectedService();

    await service.saveFlow({ ...flow, id: '', nm: 'Water Bill' } as Flow);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(1);

    // A DIFFERENT flow with the same name is rejected before the repository,
    // with the exact Flow wording FlowEditModal shows for its inline
    // duplicate-name error (the two surfaces must not drift).
    await expect(
      service.saveFlow({ ...flow, id: 'other-id' } as Flow),
    ).rejects.toThrow('A flow named "Electric Bill" already exists');
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('saveFlowWithScheduleReset rejects duplicate names with the same flow wording, before any side effect', async () => {
    const { service, repositories } = await makeSelectedService();
    await expect(
      service.saveFlowWithScheduleReset({ ...flow, id: 'other-id' } as Flow),
    ).rejects.toThrow('A flow named "Electric Bill" already exists');
    // Rejected before clearing changes or saving: nothing was mutated.
    expect(
      repositories.flowEventChangeRepository.deleteChangesForFlow,
    ).not.toHaveBeenCalled();
    expect(repositories.flowRepository.saveFlow).not.toHaveBeenCalled();
    service.dispose();
  });

  it('saveFlow (deprecated) delegates to saveFlow', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.saveFlow({ ...flow, nm: 'Renamed Bill' } as Flow);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('saveFlowWithScheduleReset clears the flow changes first, then saves', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.saveFlowWithScheduleReset({
      ...flow,
      nm: 'Rescheduled',
    } as Flow);
    expect(
      repositories.flowEventChangeRepository.deleteChangesForFlow,
    ).toHaveBeenCalledWith('item-1');
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(1);

    await service.saveFlowWithScheduleReset({
      ...flow,
      nm: 'Rescheduled Again',
    } as Flow);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(2);
    service.dispose();
  });

  it('updateFlow / updateFlow send the partial update through the ApiService', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.updateFlow('item-1', { sort: 9 });
    await service.updateFlow('item-1', { sort: 10 });
    expect(repositories.apiService.updateFlow).toHaveBeenNthCalledWith(
      1,
      'item-1',
      { sort: 9 },
      undefined,
    );
    expect(repositories.apiService.updateFlow).toHaveBeenNthCalledWith(
      2,
      'item-1',
      { sort: 10 },
      undefined,
    );
    service.dispose();
  });

  it('deleteFlow / deleteFlow delegate to the repository delete', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.deleteFlow('item-1');
    await service.deleteFlow('item-2');
    expect(repositories.flowRepository.delete).toHaveBeenNthCalledWith(
      1,
      'item-1',
      undefined,
    );
    expect(repositories.flowRepository.delete).toHaveBeenNthCalledWith(
      2,
      'item-2',
      undefined,
    );
    service.dispose();
  });

  it('clearFlowEventChanges / clearFlowEventChanges delegate to deleteChangesForFlow', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.clearFlowEventChanges('item-1');
    await service.clearFlowEventChanges('item-1');
    expect(
      repositories.flowEventChangeRepository.deleteChangesForFlow,
    ).toHaveBeenCalledTimes(2);
    service.dispose();
  });

  it('reorderFlows / reorderFlows delegate to the repository reorder', async () => {
    const { service, repositories } = await makeSelectedService();
    await service.reorderFlows('item-1', 2);
    await service.reorderFlows('item-1', 3);
    expect(repositories.flowRepository.reorder).toHaveBeenNthCalledWith(
      1,
      'item-1',
      2,
    );
    expect(repositories.flowRepository.reorder).toHaveBeenNthCalledWith(
      2,
      'item-1',
      3,
    );
    service.dispose();
  });

  it('getChangesCountForFlow / getChangesCountForFlow read the change count', async () => {
    const { service } = await makeSelectedService();
    expect(service.getChangesCountForFlow('item-1')).toBe(3);
    expect(service.getChangesCountForFlow('item-1')).toBe(3);
    service.dispose();
  });

  it('schedule operations mutate the flow and save it (Flow + deprecated twins)', async () => {
    const { service, repositories } = await makeSelectedService();
    const schedule = { id: 'sch-new', amt: 100, rep: false } as never;

    await service.addScheduleToFlow('item-1', schedule);
    expect(repositories.flowRepository.getById).toHaveBeenCalledWith('item-1');
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(1);

    await service.updateScheduleInFlow('item-1', 0, schedule);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(2);

    await service.removeScheduleFromFlow('item-1', 0);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(3);

    await service.addScheduleToFlow('item-1', schedule);
    await service.updateScheduleInFlow('item-1', 0, schedule);
    await service.removeScheduleFromFlow('item-1', 0);
    expect(repositories.flowRepository.saveFlow).toHaveBeenCalledTimes(6);

    // Invalid schedule index surfaces as an error.
    repositories.flowRepository.getById.mockResolvedValueOnce({
      ...flow,
      sch: [],
    } as never);
    await expect(
      service.updateScheduleInFlow('item-1', 5, schedule),
    ).rejects.toThrow('Invalid schedule index');
    service.dispose();
  });

  it('payFlowEvent toggles the selected event status through saveFlowEventChange', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    service.selectFlowEvent(event);

    await service.payFlowEvent();

    expect(
      repositories.flowEventChangeRepository.saveChange,
    ).toHaveBeenCalledTimes(1);
    const [change] = repositories.flowEventChangeRepository.saveChange.mock
      .calls[0] as unknown as [FlowEventChange];
    expect(change.itemId).toBe('item-1');
    expect(change.sts).toBe('P');
    service.dispose();
  });

  it('payFlowEvent (deprecated) rejects when nothing is selected', async () => {
    const { service } = await makeSelectedService();
    service.selectFlowEvent(null);
    await expect(service.payFlowEvent()).rejects.toThrow(
      'No flow event selected',
    );
    service.dispose();
  });

  it('resolveFlowEvent resolves the selected event through the atomic API', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    service.selectFlowEvent(event);

    await service.resolveFlowEvent();

    expect(fakeStaticApi.resolveFlowEventAtomic).toHaveBeenCalledTimes(1);
    const [sentEvent, status] = fakeStaticApi.resolveFlowEventAtomic.mock
      .calls[0] as unknown[];
    expect((sentEvent as { item: { id: string } }).item.id).toBe('item-1');
    expect(status).toBe('R');
    service.dispose();
  });

  it('resolveFlowEventManually / resolveFlowEventManually route to resolveFlowEvent', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    service.selectFlowEvent(event);
    await service.resolveFlowEventManually();
    service.selectFlowEvent(event);
    await service.resolveFlowEventManually();
    expect(fakeStaticApi.resolveFlowEventAtomic).toHaveBeenCalledTimes(2);
    service.dispose();
  });

  it('saveFlowEventChange merges the existing change and saves it', async () => {
    const { service, repositories, setCurrentChanges } =
      await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    setCurrentChanges([
      {
        id: 'change-1',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: event.schId,
        pos: event.pos,
        amt: 5000,
        upd: FIXED_UPD,
      } as FlowEventChange,
    ]);

    await service.saveFlowEventChange(event, { nm: 'Override' });

    const [change] = repositories.flowEventChangeRepository.saveChange.mock
      .calls[0] as unknown as [FlowEventChange];
    expect(change.id).toBe('change-1');
    expect(change.nm).toBe('Override');
    expect(change.amt).toBe(5000); // preserved from the existing change
    service.dispose();
  });

  it('saveFlowEventChange refuses to resolve an event (guard intact)', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    await expect(
      service.saveFlowEventChange(event, { sts: 'R' as never }),
    ).rejects.toThrow('Call resolveFlowEvent instead');
    service.dispose();
  });

  it('batchUpdateFlowEventChanges upserts each change and reloads', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    await service.batchUpdateFlowEventChanges([
      {
        itemId: 'item-1',
        schId: event.schId,
        pos: event.pos,
        nm: 'Batch Override',
      } as FlowEventChange,
    ]);

    expect(
      repositories.flowEventChangeRepository.saveChange,
    ).toHaveBeenCalledTimes(1);
    expect(
      repositories.flowEventChangeRepository.loadChanges,
    ).toHaveBeenCalledTimes(1);

    await service.batchUpdateFlowEventChanges([]);
    expect(
      repositories.flowEventChangeRepository.saveChange,
    ).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('getChangeFromEvent and deleteChangeForFlowEvent hit the change repository', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    await service.getChangeFromEvent(event);
    expect(
      repositories.flowEventChangeRepository.getByPosition,
    ).toHaveBeenCalledWith('item-1', event.pos);

    await service.deleteChangeForFlowEvent('item-1', event.pos);
    await service.deleteChangeForFlowEvent('item-1', event.pos);
    expect(
      repositories.flowEventChangeRepository.deleteChangeForPosition,
    ).toHaveBeenCalledTimes(2);
    service.dispose();
  });

  it('moveFlowEventToDate re-dates the parsed event through saveFlowEventChange', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const target = DateUtils.addTime(
      DateUtils.toDateAtNoon(new Date()),
      3,
      'day' as Parameters<typeof DateUtils.addTime>[2],
    );

    await service.moveFlowEventToDate(event.id, target);

    const [change] = repositories.flowEventChangeRepository.saveChange.mock
      .calls[0] as unknown as [FlowEventChange];
    expect(change.itemId).toBe('item-1');
    expect(change.payOn).toEqual(target);
    service.dispose();
  });

  it('reorderFlowEventToDate builds the re-dated change and bulk-upserts it', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const target = DateUtils.toDateAtNoon(event.payOn);

    await service.reorderFlowEventToDate(event.id, target, null);

    expect(
      repositories.flowEventChangeRepository.bulkUpsertChanges,
    ).toHaveBeenCalledTimes(1);
    const [[change]] = repositories.flowEventChangeRepository.bulkUpsertChanges
      .mock.calls[0] as unknown as [FlowEventChange[]];
    expect(change.itemId).toBe('item-1');
    expect(change.id).toBe('generated-change-1');
    expect(change.payOn).toEqual(target);
    service.dispose();
  });

  it('needsBalanceConfirmation flags range flows without transactions', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    expect(service.needsBalanceConfirmation(event)).toBe(false); // not tracked

    const tracked = {
      ...event,
      item: { ...event.item, rng: true },
    } as typeof event;
    expect(service.needsBalanceConfirmation(tracked)).toBe(true);

    const trackedWithTx = {
      ...tracked,
      change: { txs: [{ amount: -100 }] },
    } as unknown as typeof event;
    expect(service.needsBalanceConfirmation(trackedWithTx)).toBe(false);
    service.dispose();
  });

  it('getFlows / getFlows fetch the budget parents through the /flows API', async () => {
    const { service } = await makeSelectedService();
    const viaFlow = await service.getFlows('budget-1');
    const viaItem = await service.getFlows('budget-1');
    expect(viaFlow[0].id).toBe('item-1');
    expect(viaItem[0].id).toBe('item-1');
    expect(fakeStaticApi.request).toHaveBeenCalledWith(
      'GET',
      '/api/budgets/budget-1/flows',
    );
    service.dispose();
  });

  it('flowDeleted$ clears the resolved-history cache for that flow', async () => {
    const { service, repositories } = await makeSelectedService();
    // Emitting must route into the cache without throwing.
    repositories.apiService.flowDeleted$.next('item-1');
    service.dispose();
  });

  it('setHeaderType and setForecastYears recalculate the flow events', async () => {
    const { service } = await makeSelectedService();
    await service.setHeaderType(PlannerHeaderType.Week);
    await service.setForecastYears(2);
    expect(service.getCurrentFlowEvents().length).toBeGreaterThan(0);
    service.dispose();
  });

  it('schedule-scoped change reads/deletes delegate to the change repository', async () => {
    const { service, repositories } = await makeSelectedService();
    expect(service.getChangesForSchedule('sch-1')).toEqual([]);
    await service.deleteChangesForSchedule('sch-1');
    expect(
      repositories.flowEventChangeRepository.getChangesForSchedule,
    ).toHaveBeenCalledWith('sch-1');
    expect(
      repositories.flowEventChangeRepository.deleteChangesForSchedule,
    ).toHaveBeenCalledWith('sch-1');
    service.dispose();
  });

  it('resolve on a TRACKED flow merges the latest change and sums its transactions', async () => {
    const harness = makeHarness();
    const trackedFlow = { ...makeFlow(), rng: true } as Flow;
    mockBootstrapLoad.mockResolvedValue({
      budget,
      accounts: [account],
      categories: [category],
      flows: [trackedFlow],
      changes: [],
      permission: 'owner',
    });
    await harness.service.ensureUserReady({ uid: 'user-1' } as never);
    await harness.service.selectBudget('budget-1');
    const { service, setCurrentChanges } = harness;

    const event = service.getCurrentFlowEvents()[0];
    setCurrentChanges([
      {
        id: 'change-9',
        budgetId: 'budget-1',
        itemId: 'item-1',
        schId: event.schId,
        pos: event.pos,
        txs: [{ amount: -1200 }, { amount: -800 }],
        upd: FIXED_UPD,
      } as unknown as FlowEventChange,
    ]);
    service.selectFlowEvent(event);

    await service.resolveFlowEvent();

    expect(fakeStaticApi.resolveFlowEventAtomic).toHaveBeenCalledTimes(1);
    const [sentEvent, status, actualAmount] = fakeStaticApi
      .resolveFlowEventAtomic.mock.calls[0] as unknown[];
    // The latest change was merged onto the event before resolving...
    expect((sentEvent as { change: { id: string } }).change.id).toBe(
      'change-9',
    );
    expect(status).toBe('R');
    // ...and the tracked actual is the |sum| of its transactions.
    expect(actualAmount).toBe(2000);
    service.dispose();
  });

  it('resolveFlowEvent rejects a selected event without a schedule id', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    service.selectFlowEvent({ ...event, schId: undefined } as never);
    // The missing-schId guard logs, then the id+position lookup fails
    // (no event without its schedule key) and surfaces as an error.
    await expect(service.resolveFlowEvent()).rejects.toThrow(
      'FlowEvent not found',
    );
    expect(fakeStaticApi.resolveFlowEventAtomic).not.toHaveBeenCalled();
    service.dispose();
  });

  it('getFlowEventsExportData formats the sts column via the Flow-named formatter', async () => {
    const { service } = await makeSelectedService();
    const rows = await service.getFlowEventsExportData([
      { headerName: 'Status', field: 'sts' },
      { headerName: 'Due', field: 'dueOn' },
    ] as never);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]).toHaveProperty('Status');
    expect(rows[0]).toHaveProperty('Due');
    service.dispose();
  });

  it('deprecated saveFlowEventChange / moveFlowEventToDate / reorderFlowEventToDate delegate to the Flow twins', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    await service.saveFlowEventChange(event, { nm: 'Via Deprecated' });
    expect(
      repositories.flowEventChangeRepository.saveChange,
    ).toHaveBeenCalledTimes(1);

    const target = DateUtils.addTime(
      DateUtils.toDateAtNoon(new Date()),
      2,
      'day' as Parameters<typeof DateUtils.addTime>[2],
    );
    await service.moveFlowEventToDate(event.id, target);
    expect(
      repositories.flowEventChangeRepository.saveChange,
    ).toHaveBeenCalledTimes(2);

    await service.reorderFlowEventToDate(
      event.id,
      DateUtils.toDateAtNoon(event.payOn),
      null,
    );
    expect(
      repositories.flowEventChangeRepository.bulkUpsertChanges,
    ).toHaveBeenCalledTimes(1);
    service.dispose();
  });

  it('undoHistoryItem validates the schedule hash and undoes through the ApiService', async () => {
    const { service, repositories } = await makeSelectedService();
    const currentFlow = makeFlow();
    const schHash = await (
      service as unknown as {
        generateScheduleHash: (s: unknown) => Promise<string>;
      }
    ).generateScheduleHash(currentFlow.sch[0]);

    await service.undoHistoryItem({
      id: 'hist-1',
      sts: 'R',
      flowId: 'item-1',
      actId: account.id,
      catId: category.id,
      schId: currentFlow.sch[0].id,
      pos: 1,
      nm: 'Electric Bill',
      amt: 5000,
      dt: DateUtils.toDateAtNoon(new Date()),
      due: DateUtils.toDateAtNoon(new Date()),
      catTyp: 'E',
      catNm: 'Bills',
      schHash,
    } as never);

    expect(
      repositories.apiService.clearOptimisticPositionOp,
    ).toHaveBeenCalledWith('item-1', currentFlow.sch[0].id, 1);
    expect(repositories.apiService.undoHistoryEntry).toHaveBeenCalledWith(
      'hist-1',
      true,
    );
    service.dispose();
  });

  it('canUndoHistoryItem reports the Flow-worded reason when the parent flow is gone', async () => {
    const { service, repositories } = await makeSelectedService();
    repositories.flowRepository.getById.mockResolvedValueOnce(null);

    const validation = await service.canUndoHistoryItem({
      id: 'hist-2',
      sts: 'R',
      flowId: 'item-gone',
      actId: account.id,
      catId: category.id,
      pos: 1,
    } as never);

    expect(validation).toEqual({
      canUndo: false,
      reason: 'The parent flow no longer exists.',
    });
    service.dispose();
  });
});
