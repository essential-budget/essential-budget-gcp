/**
 * canUndoHistoryItem: which refusal fires for which condition.
 *
 * This is the gate the History toolbar's Undo Action button reads, and its
 * `reason` strings are shown to the user verbatim inside the Event History
 * dialog ("Cannot undo: {reason}"). Both the strings and, more importantly,
 * the mapping from condition to reason are documented on
 * docs/user-documentation/history-and-undo.md, so they are pinned here.
 *
 * The mapping is not obvious from the code alone: deleting a flow, schedule,
 * account, or category does not delete the History row, it nulls that row's
 * reference (migration 107). Whether a nulled reference refuses or is skipped
 * therefore depends on how each check guards, and the checks guard
 * differently. The account case in particular does NOT block an undo, which is
 * the opposite of what the docs claimed before this was pinned.
 *
 * Harness: the real service with fake repositories, the same shape the flow
 * delegation suite uses.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BehaviorSubject, Subject } from 'rxjs';
import { DateUtils } from '@my-eb-app/shared';
import {
  FlowEventStatus,
  type Account,
  type Budget,
  type Category,
  type Flow,
  type FlowEventChange,
  type HistoryItem,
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
const SCHEDULE_ID = 'b7e6a1c2-0000-4000-8000-000000000001';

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
  nm: 'Housing',
  sort: 1,
  upd: FIXED_UPD,
} as Category;

const makeFlow = () =>
  ({
    id: 'flow-1',
    bgt: 'budget-1',
    nm: 'Rent',
    act: account.id,
    cat: category.id,
    auto: false,
    sort: 1,
    sch: [
      {
        id: SCHEDULE_ID,
        amt: 180000,
        rep: false,
        on: DateUtils.toDateAtNoon(new Date('2026-05-01T12:00:00.000Z')),
      },
    ],
    upd: FIXED_UPD,
    account,
    category,
  }) as unknown as Flow;

function makeHarness() {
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
      budgets$: new BehaviorSubject<Budget[] | null>([budget]),
      selectedBudget$: new BehaviorSubject<Budget | null>(budget),
      getBudgetPermission: vi.fn(async () => 'owner'),
      initialize: vi.fn(async () => undefined),
      dispose: vi.fn(),
    },
    accountRepository: {
      accounts$,
      selectedAccount$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      getById: vi.fn(async (): Promise<Account | null> => account),
      dispose: vi.fn(),
    },
    categoryRepository: {
      categories$,
      selectedCategory$: new BehaviorSubject(null),
      setBudgetId: vi.fn(async () => undefined),
      getById: vi.fn(async (): Promise<Category | null> => category),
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
      getCurrentChanges: vi.fn(() => [] as FlowEventChange[]),
      setBudgetId: vi.fn(async () => undefined),
      getChangeCount: vi.fn(() => 0),
      getChangesForSchedule: vi.fn(() => [] as FlowEventChange[]),
      loadChanges: vi.fn(async () => undefined),
      getByPosition: vi.fn(async (): Promise<FlowEventChange | null> => null),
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
  return { service, repositories };
}

async function makeSelectedService() {
  const harness = makeHarness();
  await harness.service.ensureUserReady({ uid: 'user-1' } as never);
  await harness.service.selectBudget('budget-1');
  // The schedule hash is computed from timing properties only; taking it from
  // the service keeps this suite about the refusal mapping rather than about
  // hashing, and a real row carries exactly this value.
  const schHash = await (
    harness.service as unknown as {
      generateScheduleHash: (schedule: unknown) => Promise<string>;
    }
  ).generateScheduleHash(makeFlow().sch![0]);
  return { ...harness, schHash };
}

const makeRow = (overrides: Partial<HistoryItem> = {}): HistoryItem =>
  ({
    id: 'history-1',
    sts: FlowEventStatus.Resolved,
    flowId: 'flow-1',
    schId: SCHEDULE_ID,
    actId: account.id,
    catId: category.id,
    pos: 1,
    nm: 'Rent',
    amt: 180000,
    ...overrides,
  }) as unknown as HistoryItem;

beforeEach(() => {
  vi.clearAllMocks();
  (BudgetTrackerService as unknown as { instance?: unknown }).instance =
    undefined;
  (ApiService as unknown as { instance?: unknown }).instance = {
    request: vi.fn(async () => ({ flows: [makeFlow()] })),
  };
});

afterEach(() => {
  (BudgetTrackerService as unknown as { instance?: unknown }).instance =
    undefined;
  (ApiService as unknown as { instance?: unknown }).instance = undefined;
});

describe('BudgetTrackerService.canUndoHistoryItem', () => {
  it('allows an undo when the flow, schedule, account, and category are all intact', async () => {
    const { service, schHash } = await makeSelectedService();
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash })),
    ).resolves.toEqual({ canUndo: true });
    service.dispose();
  });

  it('refuses a row that is neither resolved nor deleted', async () => {
    const { service, schHash } = await makeSelectedService();
    const result = await service.canUndoHistoryItem(
      makeRow({ schHash, sts: 'S' as HistoryItem['sts'] }),
    );
    expect(result).toEqual({
      canUndo: false,
      reason: 'Only resolved and deleted events can be undone.',
    });
    service.dispose();
  });

  it('refuses when the parent flow is gone, which is how a deleted flow arrives', async () => {
    const { service, repositories, schHash } = await makeSelectedService();
    repositories.flowRepository.getById.mockResolvedValue(null);
    // Deleting a flow nulls history.flow_id rather than deleting the row, so
    // the payload reaches the check with no flow reference at all.
    for (const row of [
      makeRow({ schHash }),
      makeRow({ schHash, flowId: undefined }),
    ]) {
      await expect(service.canUndoHistoryItem(row)).resolves.toEqual({
        canUndo: false,
        reason: 'The parent flow no longer exists.',
      });
    }
    service.dispose();
  });

  it('refuses when the row names an account that no longer exists', async () => {
    const { service, repositories, schHash } = await makeSelectedService();
    repositories.accountRepository.getById.mockResolvedValue(null);
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash })),
    ).resolves.toEqual({
      canUndo: false,
      reason: 'The original account no longer exists.',
    });
    service.dispose();
  });

  it('ALLOWS the undo when the account reference itself is gone, which is what deleting an account produces', async () => {
    // The account check is guarded on the row still naming an account, and
    // deleting an account nulls that reference. So an account deletion does
    // not block the undo; it only removes the balance reversal server-side.
    // history-and-undo.md and troubleshooting.md both say so, and both said
    // the opposite before this behavior was pinned.
    const { service, repositories, schHash } = await makeSelectedService();
    repositories.accountRepository.getById.mockResolvedValue(null);
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash, actId: undefined })),
    ).resolves.toEqual({ canUndo: true });
    service.dispose();
  });

  it('refuses when the category is gone, including when the reference was nulled', async () => {
    const { service, repositories, schHash } = await makeSelectedService();
    repositories.categoryRepository.getById.mockResolvedValue(null);
    // Unlike the account check, this one is unguarded, so replacing a category
    // across your flows (which deletes the old category) blocks every row that
    // recorded it.
    for (const row of [
      makeRow({ schHash }),
      makeRow({ schHash, catId: undefined as unknown as string }),
    ]) {
      await expect(service.canUndoHistoryItem(row)).resolves.toEqual({
        canUndo: false,
        reason: 'The original category no longer exists.',
      });
    }
    service.dispose();
  });

  it('refuses a row with no schedule hash as predating undo support', async () => {
    const { service } = await makeSelectedService();
    await expect(service.canUndoHistoryItem(makeRow())).resolves.toEqual({
      canUndo: false,
      reason: 'This event was created before undo support was introduced.',
    });
    service.dispose();
  });

  it('refuses a row with no schedule reference without naming an internal concept', async () => {
    // Reached both by a genuinely legacy row and by a row whose schedule was
    // deleted (the delete nulls history.schedule_id). The payload cannot tell
    // them apart, so the wording has to cover both, and must not mention
    // schedule-independent positions: this string is shown to the user.
    const { service, schHash } = await makeSelectedService();
    const result = await service.canUndoHistoryItem(
      makeRow({ schHash, schId: undefined }),
    );
    expect(result).toEqual({
      canUndo: false,
      reason: 'The schedule this event came from is no longer available.',
    });
    expect(result.reason).not.toMatch(/schedule-independent/i);
    service.dispose();
  });

  it('refuses when the flow no longer carries that schedule', async () => {
    const { service, repositories, schHash } = await makeSelectedService();
    const flowWithoutSchedule = makeFlow();
    (flowWithoutSchedule as unknown as { sch: unknown[] }).sch = [];
    repositories.flowRepository.getById.mockResolvedValue(flowWithoutSchedule);
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash })),
    ).resolves.toEqual({
      canUndo: false,
      reason: 'The schedule for this event has been deleted.',
    });
    service.dispose();
  });

  it("refuses when the schedule's timing changed, naming resolve or delete to match the row", async () => {
    const { service } = await makeSelectedService();
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash: 'stale-hash' })),
    ).resolves.toEqual({
      canUndo: false,
      reason:
        "The schedule's timing has been modified since this event was resolved.",
    });
    await expect(
      service.canUndoHistoryItem(
        makeRow({ schHash: 'stale-hash', sts: FlowEventStatus.Deleted }),
      ),
    ).resolves.toEqual({
      canUndo: false,
      reason:
        "The schedule's timing has been modified since this event was deleted.",
    });
    service.dispose();
  });

  it('does not block an undo when only the schedule amount changed', async () => {
    // Only timing properties are hashed, so an amount edit must stay undoable.
    const { service, repositories, schHash } = await makeSelectedService();
    const repriced = makeFlow();
    (repriced as unknown as { sch: { amt: number }[] }).sch[0].amt = 999999;
    repositories.flowRepository.getById.mockResolvedValue(repriced);
    await expect(
      service.canUndoHistoryItem(makeRow({ schHash })),
    ).resolves.toEqual({ canUndo: true });
    service.dispose();
  });

  it('reports a plain reason when the check itself fails', async () => {
    const { service, repositories, schHash } = await makeSelectedService();
    repositories.flowRepository.getById.mockRejectedValue(
      new Error('network down'),
    );
    const result = await service.canUndoHistoryItem(makeRow({ schHash }));
    expect(result).toEqual({
      canUndo: false,
      reason: 'Undo eligibility could not be checked.',
    });
    service.dispose();
  });
});
