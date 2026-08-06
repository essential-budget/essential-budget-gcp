/**
 * BudgetTrackerService <-> FlowEventState delegation (flow-terminology slice
 * 1.2). The facade keeps its Flow-named public surface until slice 2.1, but it
 * now delegates to FlowEventState's Flow-named members; these tests construct
 * the REAL service with fake repositories and drive the REAL state pipeline
 * (no FlowEventState mock), so a broken delegation line cannot pass.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BehaviorSubject, Subject, firstValueFrom } from 'rxjs';
import { PlannerHeaderType, DateUtils } from '@my-eb-app/shared';
import type {
  Account,
  Budget,
  Category,
  Flow,
  FlowEvent,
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
const item = {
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
} as unknown as Flow;

function makeHarness() {
  const budgets$ = new BehaviorSubject<Budget[] | null>([budget]);
  const selectedBudget$ = new BehaviorSubject<Budget | null>(budget);
  const accounts$ = new BehaviorSubject<Account[] | null>(null);
  const categories$ = new BehaviorSubject<Category[] | null>(null);
  const flows$ = new BehaviorSubject<Flow[] | null>(null);
  const changes$ = new BehaviorSubject<FlowEventChange[] | null>(null);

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
      dispose: vi.fn(),
    },
    categoryRepository: {
      categories$,
      selectedCategory$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    flowRepository: {
      flows$: flows$,
      selectedFlow$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    flowEventChangeRepository: {
      changes$,
      getCurrentChanges: vi.fn(() => [] as FlowEventChange[]),
      setBudgetId: vi.fn(async () => undefined),
      reorderFlowEvent: vi.fn(async () => undefined),
      saveChange: vi.fn(async () => undefined),
      generateChangeId: vi.fn(() => 'change-new-1'),
      bulkUpsertChanges: vi.fn(async () => undefined),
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
      // The store-hydration seam: pushing into the repo subjects is exactly
      // what the real EntityStateStore-backed repositories do.
      hydrateBudgetBootstrap: vi.fn(
        (payload: {
          budget: Budget;
          accounts?: Account[];
          categories?: Category[];
          items?: Flow[];
          changes?: FlowEventChange[];
        }) => {
          selectedBudget$.next(payload.budget);
          if (payload.accounts !== undefined) accounts$.next(payload.accounts);
          if (payload.categories !== undefined)
            categories$.next(payload.categories);
          if (payload.items !== undefined) flows$.next(payload.items);
          if (payload.changes !== undefined) changes$.next(payload.changes);
        },
      ),
      dispose: vi.fn(),
    },
  };

  mockBootstrapLoad.mockResolvedValue({
    budget,
    accounts: [account],
    categories: [category],
    flows: [item],
    changes: [],
    permission: 'owner',
  });

  const service = BudgetTrackerService.getInstance(
    repositories as unknown as Parameters<
      typeof BudgetTrackerService.getInstance
    >[0],
  );
  return { service, repositories };
}

const fakeStaticApi = {
  resolveFlowEventAtomic: vi.fn(async () => undefined),
  deleteFlowEventAtomic: vi.fn(async () => undefined),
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

describe('BudgetTrackerService flow-event delegation', () => {
  it('selectBudget loads the bootstrap and calculates events through FlowEventState', async () => {
    const { service, repositories } = await makeSelectedService();

    expect(mockBootstrapLoad).toHaveBeenCalledWith(
      expect.objectContaining({ budgetId: 'budget-1' }),
    );
    expect(repositories.apiService.hydrateBudgetBootstrap).toHaveBeenCalled();

    const events = service.getCurrentFlowEvents();
    expect(events.length).toBeGreaterThan(0);
    expect(events[0].item.id).toBe('item-1');
    expect(await firstValueFrom(service.flowEvents$)).toEqual(events);

    // Planner stream carries headers on top of the events.
    expect(service.getCurrentPlannerEvents().length).toBeGreaterThan(
      events.length - 1,
    );
    service.dispose();
  });

  it('selects receipt access context without entering planner calculation', async () => {
    const { service } = makeHarness();
    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
    });
    await service.ensureUserReady({ uid: 'user-1' } as never);

    await service.selectBudgetContext('budget-1');

    expect(service.hasBudgetContext('budget-1')).toBe(true);
    expect(service.hasCoreBudgetData('budget-1')).toBe(false);
    expect(service.getCurrentFlowEvents()).toEqual([]);
    expect(mockBootstrapLoad).toHaveBeenCalledWith({
      budgetId: 'budget-1',
      include: ['permission'],
    });
    service.dispose();
  });

  it('hydrates categories and flows for the receipt profile without planner calculation', async () => {
    // Regression: the receipt line-item Map pickers read the budget's flows +
    // categories out of the entity store. A permission-only context left them
    // unloaded on a direct receipt-route landing, so edit mode rendered an
    // empty Map dropdown while the view chips (server proposal) looked fine.
    const { service, repositories } = makeHarness();
    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
      categories: [category],
      flows: [item],
    });
    await service.ensureUserReady({ uid: 'user-1' } as never);

    await service.selectBudgetContext('budget-1', [
      'permission',
      'categories',
      'flows',
    ]);

    expect(mockBootstrapLoad).toHaveBeenCalledWith({
      budgetId: 'budget-1',
      include: ['permission', 'categories', 'flows'],
    });
    expect(repositories.apiService.hydrateBudgetBootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ categories: [category], items: [item] }),
    );
    expect(
      service.hasBudgetProfileData('budget-1', [
        'permission',
        'categories',
        'flows',
      ]),
    ).toBe(true);
    expect(service.hasCoreBudgetData('budget-1')).toBe(false);
    expect(service.getCurrentFlowEvents()).toEqual([]);

    // Re-entering the same profile is a no-op: everything is already loaded.
    mockBootstrapLoad.mockClear();
    await service.selectBudgetContext('budget-1', [
      'permission',
      'categories',
      'flows',
    ]);
    expect(mockBootstrapLoad).not.toHaveBeenCalled();
    service.dispose();
  });

  it('refetches when a broader profile follows a permission-only context', async () => {
    const { service } = makeHarness();
    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
    });
    await service.ensureUserReady({ uid: 'user-1' } as never);
    await service.selectBudgetContext('budget-1');

    expect(
      service.hasBudgetProfileData('budget-1', ['permission', 'flows']),
    ).toBe(false);

    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
      categories: [category],
      flows: [item],
    });
    await service.selectBudgetContext('budget-1', [
      'permission',
      'categories',
      'flows',
    ]);

    expect(mockBootstrapLoad).toHaveBeenLastCalledWith({
      budgetId: 'budget-1',
      include: ['permission', 'categories', 'flows'],
    });
    expect(
      service.hasBudgetProfileData('budget-1', ['permission', 'flows']),
    ).toBe(true);
    service.dispose();
  });

  it('treats core data as satisfying any profile and resets loaded slices on budget switch', async () => {
    const { service } = await makeSelectedService();
    expect(
      service.hasBudgetProfileData('budget-1', [
        'permission',
        'categories',
        'flows',
      ]),
    ).toBe(true);

    const otherBudget = { id: 'budget-2', nm: 'Other' } as Budget;
    mockBootstrapLoad.mockResolvedValueOnce({
      budget: otherBudget,
      permission: 'view',
    });
    await service.selectBudgetContext('budget-2');

    // budget-2 loaded permission only; budget-1's slices must not leak over.
    expect(
      service.hasBudgetProfileData('budget-2', ['permission', 'flows']),
    ).toBe(false);
    expect(service.hasBudgetProfileData('budget-2', ['permission'])).toBe(true);
    service.dispose();
  });

  it('fully selects and recalculates after receipt-only context', async () => {
    const { service } = makeHarness();
    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
    });
    await service.ensureUserReady({ uid: 'user-1' } as never);
    await service.selectBudgetContext('budget-1');

    await service.selectBudget('budget-1');

    expect(service.hasCoreBudgetData('budget-1')).toBe(true);
    expect(service.getCurrentFlowEvents().length).toBeGreaterThan(0);
    expect(mockBootstrapLoad).toHaveBeenLastCalledWith({
      budgetId: 'budget-1',
    });
    service.dispose();
  });

  it('keeps calculated events when the same budget enters receipt context', async () => {
    const { service } = await makeSelectedService();
    const eventsBefore = service.getCurrentFlowEvents();
    mockBootstrapLoad.mockClear();

    await service.selectBudgetContext('budget-1');

    expect(mockBootstrapLoad).not.toHaveBeenCalled();
    expect(service.getCurrentFlowEvents()).toEqual(eventsBefore);
    expect(service.hasCoreBudgetData('budget-1')).toBe(true);
    service.dispose();
  });

  it('clears calculated events when receipt context switches budgets', async () => {
    const { service } = await makeSelectedService();
    const otherBudget = { id: 'budget-2', nm: 'Other' } as Budget;
    mockBootstrapLoad.mockResolvedValueOnce({
      budget: otherBudget,
      permission: 'view',
    });

    await service.selectBudgetContext('budget-2');

    expect(service.getCurrentFlowEvents()).toEqual([]);
    expect(service.hasBudgetContext('budget-2')).toBe(true);
    expect(service.hasCoreBudgetData('budget-2')).toBe(false);
    service.dispose();
  });

  it('rejects an incomplete full bootstrap instead of skipping recalculation', async () => {
    const { service } = makeHarness();
    mockBootstrapLoad.mockResolvedValueOnce({
      budget,
      permission: 'owner',
    });
    await service.ensureUserReady({ uid: 'user-1' } as never);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    await expect(service.selectBudget('budget-1')).rejects.toThrow(
      'Full budget bootstrap omitted required planner data.',
    );

    expect(service.hasCoreBudgetData('budget-1')).toBe(false);
    expect(service.getCurrentFlowEvents()).toEqual([]);
    consoleError.mockRestore();
    service.dispose();
  });

  it('selectFlowEvent / selectedFlowEvent$ round-trips through the state', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    service.selectFlowEvent(event);
    expect(await firstValueFrom(service.selectedFlowEvent$)).toBe(event);

    service.selectFlowEvent(null);
    expect(await firstValueFrom(service.selectedFlowEvent$)).toBeNull();
    service.dispose();
  });

  it('moveFlowEventOptimistic repositions the event in the planner stream', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const target = DateUtils.addTime(
      DateUtils.toDateAtNoon(new Date()),
      7,
      'day' as Parameters<typeof DateUtils.addTime>[2],
    );

    service.moveFlowEventOptimistic(event.id, target, null);

    const moved = service.getCurrentFlowEvents().find((e) => e.id === event.id);
    expect(moved?.payOn).toEqual(target);
    service.dispose();
  });

  it('reorderFlowEvent delegates the drag to reorderFlowEvent with the planner rows', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];

    await service.reorderFlowEvent(event.id, 0);

    expect(
      repositories.flowEventChangeRepository.reorderFlowEvent,
    ).toHaveBeenCalledWith(event.id, 0, service.getCurrentPlannerEvents());
    service.dispose();
  });

  it('reorderFlowEvent swallows a repository failure (optimistic update already applied)', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    repositories.flowEventChangeRepository.reorderFlowEvent.mockRejectedValueOnce(
      new Error('db down'),
    );

    // Must NOT throw: re-throwing after the optimistic move breaks the UI.
    await service.reorderFlowEvent(event.id, 0);

    expect(consoleError).toHaveBeenCalledWith(
      'Error reordering flow event:',
      expect.any(Error),
    );
    consoleError.mockRestore();
    service.dispose();
  });

  it('moveFlowEventToDate falls back to item-id+position lookup and rejects for an unknown event', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    // 'itemId-position' id that does NOT equal any event.id directly, so the
    // item-id+position fallback resolves it (covers the fallback branch).
    const compositeId = `${event.item.id}-${event.pos}`;
    if (compositeId !== event.id) {
      await service.moveFlowEventToDate(compositeId, new Date('2026-08-01'));
    }

    // Unknown id AND unknown item/pos -> error path rethrows.
    await expect(
      service.moveFlowEventToDate(`${event.item.id}-9999`, new Date()),
    ).rejects.toThrow('not found');
    expect(consoleError).toHaveBeenCalledWith(
      'Error moving flow event to date:',
      expect.any(Error),
    );
    consoleError.mockRestore();
    service.dispose();
  });

  it('recalculateFlowEvents delegates and refreshes the planner stream', async () => {
    const { service } = await makeSelectedService();
    await service.recalculateFlowEvents(PlannerHeaderType.Month, 6);
    expect(service.getCurrentFlowEvents().length).toBeGreaterThan(0);
    service.dispose();
  });

  it('refreshCurrentBudget reloads via the preserve-events path', async () => {
    const { service } = await makeSelectedService();
    await service.refreshCurrentBudget();
    expect(mockBootstrapLoad).toHaveBeenCalledTimes(2);
    expect(service.getCurrentFlowEvents().length).toBeGreaterThan(0);
    service.dispose();
  });

  it('getFlowEventsExportData exports rows from the current events', async () => {
    const { service } = await makeSelectedService();
    const rows = await service.getFlowEventsExportData([
      { headerName: 'Name', field: 'nm' },
      { headerName: 'Status', field: 'sts' },
      { headerName: 'Due', field: 'dueOn' },
      { headerName: 'Pay', field: 'payOn' },
    ] as never);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].Name).toBe('Electric Bill');
    expect(rows[0]).toHaveProperty('Status');
    expect(rows[0]).toHaveProperty('Due');
    expect(rows[0]).toHaveProperty('Pay');
    service.dispose();
  });

  it('reorderFlowEventToDate rethrows and logs when the bulk upsert fails', async () => {
    const { service, repositories } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    repositories.flowEventChangeRepository.bulkUpsertChanges.mockRejectedValueOnce(
      new Error('db down'),
    );

    await expect(
      service.reorderFlowEventToDate(event.id, new Date('2026-08-01'), null),
    ).rejects.toThrow('db down');
    expect(consoleError).toHaveBeenCalledWith(
      'Error reordering flow event to date:',
      expect.any(Error),
    );
    consoleError.mockRestore();
    service.dispose();
  });

  it('payFlowEvent rejects when nothing is selected', async () => {
    const { service } = await makeSelectedService();
    await expect(service.payFlowEvent()).rejects.toThrow(
      'No flow event selected.',
    );
    service.dispose();
  });

  it('resolveFlowEvent no-ops when nothing is selected', async () => {
    const { service } = await makeSelectedService();
    await service.resolveFlowEvent();
    expect(fakeStaticApi.resolveFlowEventAtomic).not.toHaveBeenCalled();
    service.dispose();
  });

  it('resolveFlowEvent resolves the selected event atomically and clears the selection', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0];
    service.selectFlowEvent(event);

    await service.resolveFlowEvent();

    expect(fakeStaticApi.resolveFlowEventAtomic).toHaveBeenCalledWith(
      event,
      'R',
      undefined,
      undefined,
    );
    expect(await firstValueFrom(service.selectedFlowEvent$)).toBeNull();
    service.dispose();
  });

  it('resolveFlowByIdAndPosition rejects for an unknown event', async () => {
    const { service } = await makeSelectedService();
    await expect(
      service.resolveFlowByIdAndPosition('nope', 99, 'sch-x'),
    ).rejects.toThrow('FlowEvent not found');
    service.dispose();
  });

  it('resolve on a transfer flow without a destination account rejects with Flow-worded copy', async () => {
    const harness = makeHarness();
    const transferCategory = {
      id: 'category-t',
      bgt: 'budget-1',
      typ: 'T',
      nm: 'Transfers',
      sort: 2,
      upd: FIXED_UPD,
    } as Category;
    // A transfer flow with NO destination account (no `xfr`).
    const transferFlow = {
      id: 'item-t',
      bgt: 'budget-1',
      nm: 'Savings Transfer',
      act: account.id,
      cat: transferCategory.id,
      auto: false,
      sort: 2,
      sch: [
        {
          id: 'b7e6a1c2-0000-4000-8000-000000000002',
          amt: 10000,
          rep: false,
          on: DateUtils.toDateAtNoon(new Date()),
        },
      ],
      upd: FIXED_UPD,
      account,
      category: transferCategory,
    } as unknown as Flow;
    mockBootstrapLoad.mockResolvedValue({
      budget,
      accounts: [account],
      categories: [category, transferCategory],
      flows: [transferFlow],
      changes: [],
      permission: 'owner',
    });
    await harness.service.ensureUserReady({ uid: 'user-1' } as never);
    await harness.service.selectBudget('budget-1');
    const { service } = harness;

    const event = service
      .getCurrentFlowEvents()
      .find((e) => e.item.id === 'item-t') as FlowEvent;
    expect(event).toBeDefined();

    await expect(
      service.resolveFlowByIdAndPosition(
        'item-t',
        event.pos,
        event.schId as string,
      ),
    ).rejects.toThrow(
      'Cannot resolve transfer flow: No destination account specified. ' +
        'Please edit the flow and select a destination account.',
    );
    expect(fakeStaticApi.resolveFlowEventAtomic).not.toHaveBeenCalled();
    service.dispose();
  });

  it('historyItemsRemoved$ drops the removed entries from the resolved-history cache by flowId key', async () => {
    const { service, repositories } = await makeSelectedService();

    repositories.historyRepository.getResolvedItemsForYear.mockResolvedValue([
      {
        id: 'h9',
        sts: 'R',
        dt: new Date('2026-03-01T12:00:00Z'),
        cre: new Date('2026-03-01T12:00:00Z'),
        flowId: 'item-1',
        pos: 7,
        due: new Date('2026-03-01T12:00:00Z'),
        nm: 'Rent',
        amt: 120000,
        catId: 'cat-1',
        catTyp: 'E',
        catNm: 'Housing',
        upd: '2026-03-01T12:00:00.000Z',
      },
    ] as never);
    await service.ensureHistoryYearsCached([2026]);
    expect(service.getHistoryItemsForYears([2026])).toHaveLength(1);

    repositories.apiService.historyItemsRemoved$.next(['h9']);

    expect(service.getHistoryItemsForYears([2026])).toHaveLength(0);
  });

  it('deleteFlowEvent posts the atomic delete and clears the selection', async () => {
    const { service } = await makeSelectedService();
    const event = service.getCurrentFlowEvents()[0] as FlowEvent;
    service.selectFlowEvent(event);

    await service.deleteFlowEvent(event);

    expect(fakeStaticApi.deleteFlowEventAtomic).toHaveBeenCalledWith(
      event,
      undefined,
    );
    expect(await firstValueFrom(service.selectedFlowEvent$)).toBeNull();
    service.dispose();
  });
});
