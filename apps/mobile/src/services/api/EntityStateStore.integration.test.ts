/**
 * EntityStateStore Integration Tests (Phase 4-Pre.2)
 *
 * Pin down the SSE event flow: dataSyncSSE → EntityStateStore handlers.
 * These test REAL handler logic with mock transport. The subscription
 * wiring and handler logic are exercised as in production.
 *
 * Covers:
 * - Budget/Account/Category/Flow/FlowEvent/History CRUD via SSE
 * - Optimistic confirmation (correlationId matching)
 * - Version filtering (stale event rejection)
 * - Budget ID guard (events for wrong budget ignored)
 * - Composite events (multi-entity operations)
 * - Bulk events (batched entity updates)
 * - Reconnection (sseReconnected$, budgetRefreshRequired$)
 * - Heartbeat stale (cache clearing)
 * - Category hierarchy rebuild
 * - Flow deletion emits itemDeleted$
 * - AI quota and icon generation progress events
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── Hoisted mocks ────────────────────────────────────────────────

const {
  mockDataSyncSSE,
  mockEventAckService,
  mockRefetchRateLimiter,
  capturedHandlers,
} = vi.hoisted(() => {
  const handlers = new Map<string, Array<(event: unknown) => void>>();
  return {
    mockDataSyncSSE: {
      subscribe: vi.fn(
        (eventType: string, handler: (event: unknown) => void) => {
          const list = handlers.get(eventType) || [];
          list.push(handler);
          handlers.set(eventType, list);
        },
      ),
      isConnected: vi.fn().mockReturnValue(true),
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
    mockEventAckService: {
      queueAck: vi.fn(),
    },
    mockRefetchRateLimiter: {
      canRefetch: vi.fn().mockReturnValue(true),
      markRefetched: vi.fn(),
    },
    capturedHandlers: handlers,
  };
});

function fireSSE(eventType: string, event: unknown): void {
  const list = capturedHandlers.get(eventType);
  if (!list || list.length === 0) {
    throw new Error(
      `No handler registered for "${eventType}". Registered: ${[...capturedHandlers.keys()].join(', ')}`,
    );
  }
  for (const handler of list) {
    handler(event);
  }
}

// Mock Firebase
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn().mockImplementation(() => ({
    setCustomParameters: vi.fn(),
  })),
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

vi.mock('../DataSyncSSEService', () => ({
  dataSyncSSE: mockDataSyncSSE,
}));

vi.mock('../EventAckService', () => ({
  eventAckService: mockEventAckService,
}));

vi.mock('../sse/RefetchRateLimiter', () => ({
  refetchRateLimiter: mockRefetchRateLimiter,
}));

vi.mock('@my-eb-app/shared', () => ({
  DateUtils: {
    toDateAtNoon: vi.fn((date: Date | string) => {
      const d = typeof date === 'string' ? new Date(date) : date;
      d.setHours(12, 0, 0, 0);
      return d;
    }),
  },
}));

// ── Import after mocks ──────────────────────────────────────────

import { EntityStateStore } from './EntityStateStore';
import { initializeSSESync, _resetForTesting } from './sse-handlers';
import type {
  Flow,
  Account,
  Category,
  Budget,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';

// ── Test helpers ────────────────────────────────────────────────

const BUDGET_ID = 'budget-1';
const NOW = new Date().toISOString();

function createTestBudget(overrides: Partial<Budget> & { id: string }): Budget {
  return {
    nm: 'Test Budget',
    cur: 'USD',
    ver: 1,
    upd: NOW,
    ...overrides,
  } as Budget;
}

function createTestAccount(
  overrides: Partial<Account> & { id: string },
): Account {
  return {
    nm: 'Test Account',
    bgt: BUDGET_ID,
    bal: 0,
    sort: 1,
    typ: 'checking' as const,
    ver: 1,
    upd: NOW,
    ...overrides,
  } as Account;
}

function createTestCategory(
  overrides: Partial<Category> & { id: string },
): Category {
  return {
    nm: 'Test Category',
    bgt: BUDGET_ID,
    typ: 'E' as const,
    sort: 1,
    children: [],
    ver: 1,
    upd: NOW,
    ...overrides,
  } as Category;
}

function createTestItem(overrides: Partial<Flow> & { id: string }): Flow {
  const cat = createTestCategory({ id: overrides.cat || 'cat-1' });
  const act = createTestAccount({ id: overrides.act || 'act-1' });
  return {
    nm: 'Test Flow',
    bgt: BUDGET_ID,
    act: overrides.act || 'act-1',
    cat: overrides.cat || 'cat-1',
    auto: false,
    sort: 1,
    sch: [],
    ver: 1,
    upd: NOW,
    category: cat,
    account: act,
    ...overrides,
  } as Flow;
}

function createTestChange(
  overrides: Partial<FlowEventChange> & {
    itemId: string;
    schId: string;
    pos: number;
  },
): FlowEventChange {
  return {
    id: `change-${overrides.schId}-${overrides.pos}`,
    budgetId: BUDGET_ID,
    ver: 1,
    upd: NOW,
    ...overrides,
  } as FlowEventChange;
}

// ── Tests ───────────────────────────────────────────────────────

describe('EntityStateStore - SSE Event Flow Integration', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    capturedHandlers.clear();
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  // ─── SSE subscription wiring ──────────────────────────────────

  describe('setupSSEListeners wiring', () => {
    it('subscribes to all expected event types', () => {
      const registered = [...capturedHandlers.keys()];
      expect(registered).toContain('system.connected');
      expect(registered).toContain('system.heartbeat');
      expect(registered).toContain('system.heartbeatStale');
      expect(registered).toContain('system.pendingEventsFailed');
      expect(registered).toContain('budget');
      expect(registered).toContain('account');
      expect(registered).toContain('category');
      expect(registered).toContain('flow');
      expect(registered).toContain('flow-event');
      expect(registered).toContain('history');
      expect(registered).toContain('bulk');
      expect(registered).toContain('composite');
      expect(registered).toContain('ai-quota');
      expect(registered).toContain('icon-generation-progress');
    });
  });

  // ─── Budget CRUD ──────────────────────────────────────────────

  describe('budget CRUD via SSE', () => {
    it('budget.created adds new budget to list', () => {
      const existing = createTestBudget({ id: 'b-existing' });
      stateManager.setBudgets([existing]);

      const newBudget = createTestBudget({ id: 'b-new', nm: 'New Budget' });
      fireSSE('budget', {
        eventType: 'budget',
        operation: 'created',
        entityId: 'b-new',
        timestamp: NOW,
        data: newBudget,
      });

      expect(stateManager.currentBudgets).toHaveLength(2);
      expect(
        stateManager.currentBudgets!.find((b) => b.id === 'b-new'),
      ).toBeTruthy();
    });

    it('budget.updated merges data into existing budget', () => {
      const budget = createTestBudget({ id: 'b-1', nm: 'Old Name', ver: 1 });
      stateManager.setBudgets([budget]);

      fireSSE('budget', {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: NOW,
        data: { ...budget, nm: 'New Name', ver: 2 },
      });

      expect(stateManager.currentBudgets![0].nm).toBe('New Name');
    });

    it('budget.updated with stale version is skipped', () => {
      const budget = createTestBudget({ id: 'b-1', nm: 'Current', ver: 5 });
      stateManager.setBudgets([budget]);

      fireSSE('budget', {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: NOW,
        data: { ...budget, nm: 'Stale', ver: 3 },
      });

      expect(stateManager.currentBudgets![0].nm).toBe('Current');
    });

    it('budget.updated also updates selectedBudget if matching', () => {
      const budget = createTestBudget({ id: 'b-1', nm: 'Old', ver: 1 });
      stateManager.setBudgets([budget]);
      stateManager.setSelectedBudget(budget);

      fireSSE('budget', {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: NOW,
        data: { ...budget, nm: 'Updated', ver: 2 },
      });

      expect(stateManager.currentSelectedBudget!.nm).toBe('Updated');
    });

    it('budget.deleted removes budget and emits access revoked if selected', () => {
      const budget = createTestBudget({ id: 'b-1' });
      stateManager.setBudgets([budget]);
      stateManager.setSelectedBudget(budget);

      let revokedId: string | undefined;
      stateManager.budgetAccessRevoked$.subscribe((id) => {
        revokedId = id;
      });

      fireSSE('budget', {
        eventType: 'budget',
        operation: 'deleted',
        entityId: 'b-1',
        timestamp: NOW,
        data: null,
      });

      expect(stateManager.currentBudgets).toHaveLength(0);
      expect(stateManager.currentSelectedBudget).toBeNull();
      expect(revokedId).toBe('b-1');
    });

    it('budget.created does not duplicate if already exists', () => {
      const budget = createTestBudget({ id: 'b-1' });
      stateManager.setBudgets([budget]);

      fireSSE('budget', {
        eventType: 'budget',
        operation: 'created',
        entityId: 'b-1',
        timestamp: NOW,
        data: budget,
      });

      expect(stateManager.currentBudgets).toHaveLength(1);
    });
  });

  // ─── Account CRUD ─────────────────────────────────────────────

  describe('account CRUD via SSE', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('account.created adds new account', () => {
      stateManager.setAccounts([createTestAccount({ id: 'a-1' })]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'created',
        entityId: 'a-new',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-new', nm: 'New Account' }),
      });

      expect(stateManager.currentAccounts).toHaveLength(2);
    });

    it('account.updated replaces existing account', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Old', ver: 1 }),
      ]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Updated', ver: 2 }),
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Updated');
    });

    it('account.updated with stale version is skipped', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Current', ver: 5 }),
      ]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Stale', ver: 3 }),
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Current');
    });

    it('account.deleted removes account', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1' }),
        createTestAccount({ id: 'a-2' }),
      ]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'deleted',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: null,
      });

      expect(stateManager.currentAccounts).toHaveLength(1);
      expect(stateManager.currentAccounts![0].id).toBe('a-2');
    });
  });

  // ─── Flow delete flow ─────────────────────────────────────────

  describe('item delete flow', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('item.deleted removes item and emits itemDeleted$', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1' }),
        createTestItem({ id: 'i-2' }),
      ]);

      let deletedId: string | undefined;
      stateManager.itemDeleted$.subscribe((id) => {
        deletedId = id;
      });

      fireSSE('flow', {
        eventType: 'flow',
        operation: 'deleted',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: null,
      });

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('i-2');
      expect(deletedId).toBe('i-1');
    });

    it('item.deleted clears selectedItem if matching', () => {
      const item = createTestItem({ id: 'i-1' });
      stateManager.setFlows([item]);
      stateManager.setSelectedFlow(item);

      fireSSE('flow', {
        eventType: 'flow',
        operation: 'deleted',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: null,
      });

      expect(stateManager.currentSelectedFlow).toBeNull();
    });
  });

  // ─── Budget ID guard ──────────────────────────────────────────

  describe('budget ID guard', () => {
    it('events for non-selected budget are ignored', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Original' }),
      ]);

      // Fire event for a different budget
      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: 'different-budget',
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Should Not Apply' }),
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Original');
    });

    it('events with no budgetId pass for budget-type events', () => {
      stateManager.setBudgets([
        createTestBudget({ id: 'b-1', nm: 'Old', ver: 1 }),
      ]);

      // Budget events don't use shouldProcessEvent (they manage their own list)
      fireSSE('budget', {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: NOW,
        data: createTestBudget({ id: 'b-1', nm: 'New', ver: 2 }),
      });

      expect(stateManager.currentBudgets![0].nm).toBe('New');
    });
  });

  // ─── Version filtering ────────────────────────────────────────

  describe('version filtering', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('category.updated with stale version is skipped', () => {
      stateManager.setCategories([
        createTestCategory({ id: 'c-1', nm: 'Current', ver: 5 }),
      ]);

      fireSSE('category', {
        eventType: 'category',
        operation: 'updated',
        entityId: 'c-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestCategory({ id: 'c-1', nm: 'Stale', ver: 3 }),
      });

      expect(stateManager.currentCategories![0].nm).toBe('Current');
    });

    it('item.updated with stale version is skipped', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1', nm: 'Current', ver: 5 }),
      ]);

      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestItem({ id: 'i-1', nm: 'Stale', ver: 3 }),
      });

      expect(stateManager.currentFlows![0].nm).toBe('Current');
    });

    it('item-event.updated with stale version is skipped', () => {
      stateManager.setChanges([
        createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0, ver: 5 }),
      ]);

      fireSSE('flow-event', {
        eventType: 'flow-event',
        operation: 'updated',
        entityId: 's-1',
        budgetId: BUDGET_ID,
        itemId: 'i-1',
        timestamp: NOW,
        data: createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0, ver: 3 }),
      });

      expect(stateManager.currentChanges[0].ver).toBe(5);
    });

    it('event with undefined version is allowed (backwards compat)', () => {
      stateManager.setFlows([
        createTestItem({
          id: 'i-1',
          nm: 'Old',
          ver: undefined as unknown as number,
        }),
      ]);

      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestItem({
          id: 'i-1',
          nm: 'New',
          ver: undefined as unknown as number,
        }),
      });

      expect(stateManager.currentFlows![0].nm).toBe('New');
    });
  });

  // ─── Optimistic confirmation ──────────────────────────────────

  describe('optimistic confirmation via SSE', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('SSE event with matching correlationId confirms optimistic create (replaces temp ID)', () => {
      const tempItem = createTestItem({ id: 'temp-123', nm: 'Temp Flow' });
      stateManager.setFlows([tempItem]);

      stateManager.trackOptimistic('corr-1', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: vi.fn(),
      });

      const realItem = createTestItem({ id: 'real-123', nm: 'Real Flow' });
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'created',
        entityId: 'real-123',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-1',
        data: realItem,
      });

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('real-123');
      expect(stateManager.hasPendingOptimistic('corr-1')).toBe(false);
    });

    it('SSE event with matching correlationId confirms optimistic update and applies data', () => {
      const item = createTestItem({ id: 'i-1', nm: 'Original', ver: 1 });
      stateManager.setFlows([item]);

      stateManager.trackOptimistic('corr-2', {
        entityType: 'flow',
        operation: 'update',
        entityId: 'i-1',
        rollback: vi.fn(),
      });

      const updated = createTestItem({ id: 'i-1', nm: 'Updated', ver: 2 });
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-2',
        data: updated,
      });

      expect(stateManager.currentFlows![0].nm).toBe('Updated');
      expect(stateManager.hasPendingOptimistic('corr-2')).toBe(false);
    });

    it('SSE event without matching correlationId does NOT confirm optimistic', () => {
      const item = createTestItem({ id: 'i-1', nm: 'Old', ver: 1 });
      stateManager.setFlows([item]);

      stateManager.trackOptimistic('corr-mine', {
        entityType: 'flow',
        operation: 'update',
        entityId: 'i-1',
        rollback: vi.fn(),
      });

      // Event from another user (different correlationId)
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-someone-else',
        data: createTestItem({ id: 'i-1', nm: 'External Update', ver: 2 }),
      });

      // The update should still be applied (external change)
      expect(stateManager.currentFlows![0].nm).toBe('External Update');
      // But our pending optimistic should still exist
      expect(stateManager.hasPendingOptimistic('corr-mine')).toBe(true);
    });

    it('account optimistic confirmation replaces temp account', () => {
      const tempAccount = createTestAccount({ id: 'temp-a', nm: 'Temp' });
      stateManager.setAccounts([tempAccount]);

      stateManager.trackOptimistic('corr-a', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-a',
        rollback: vi.fn(),
      });

      const realAccount = createTestAccount({
        id: 'real-a',
        nm: 'Real Account',
      });
      fireSSE('account', {
        eventType: 'account',
        operation: 'created',
        entityId: 'real-a',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-a',
        data: realAccount,
      });

      expect(stateManager.currentAccounts).toHaveLength(1);
      expect(stateManager.currentAccounts![0].id).toBe('real-a');
    });
  });

  // ─── Category hierarchy ───────────────────────────────────────

  describe('category hierarchy rebuild', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('category.created triggers hierarchy rebuild with parent-child relationships', () => {
      const parent = createTestCategory({
        id: 'c-parent',
        nm: 'Parent',
        sort: 1,
      });
      stateManager.setCategories([parent]);

      const child = createTestCategory({
        id: 'c-child',
        nm: 'Child',
        sort: 2,
        par: 'c-parent',
      });
      fireSSE('category', {
        eventType: 'category',
        operation: 'created',
        entityId: 'c-child',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: child,
      });

      const categories = stateManager.currentCategories!;
      expect(categories).toHaveLength(2);

      // Parent should have child in its children array
      const parentCat = categories.find((c) => c.id === 'c-parent')!;
      expect(parentCat.children).toHaveLength(1);
      expect(parentCat.children![0].id).toBe('c-child');
    });

    it('category.updated rebuilds hierarchy', () => {
      const parent = createTestCategory({ id: 'c-parent', sort: 1, ver: 1 });
      const child = createTestCategory({
        id: 'c-child',
        sort: 2,
        par: 'c-parent',
        ver: 1,
      });
      stateManager.setCategories([parent, child]);

      fireSSE('category', {
        eventType: 'category',
        operation: 'updated',
        entityId: 'c-child',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestCategory({
          id: 'c-child',
          nm: 'Updated Child',
          sort: 2,
          par: 'c-parent',
          ver: 2,
        }),
      });

      const cats = stateManager.currentCategories!;
      const parentCat = cats.find((c) => c.id === 'c-parent')!;
      expect(parentCat.children).toHaveLength(1);
      expect(parentCat.children![0].nm).toBe('Updated Child');
    });

    it('categories are sorted by sort field', () => {
      stateManager.setCategories([
        createTestCategory({ id: 'c-3', sort: 3, ver: 1 }),
        createTestCategory({ id: 'c-1', sort: 1, ver: 1 }),
      ]);

      fireSSE('category', {
        eventType: 'category',
        operation: 'created',
        entityId: 'c-2',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestCategory({ id: 'c-2', sort: 2 }),
      });

      const ids = stateManager.currentCategories!.map((c) => c.id);
      expect(ids).toEqual(['c-1', 'c-2', 'c-3']);
    });
  });

  // ─── Flow-event CRUD ──────────────────────────────────────────

  describe('item-event CRUD via SSE', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('item-event.created adds change record', () => {
      stateManager.setChanges([]);

      const change = createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0 });
      fireSSE('flow-event', {
        eventType: 'flow-event',
        operation: 'created',
        entityId: 's-1',
        budgetId: BUDGET_ID,
        itemId: 'i-1',
        timestamp: NOW,
        data: change,
      });

      expect(stateManager.currentChanges).toHaveLength(1);
    });

    it('item-event.updated upserts by schId+pos', () => {
      const existing = createTestChange({
        itemId: 'i-1',
        schId: 's-1',
        pos: 0,
        ver: 1,
      });
      stateManager.setChanges([existing]);

      const updated = createTestChange({
        itemId: 'i-1',
        schId: 's-1',
        pos: 0,
        ver: 2,
      });
      fireSSE('flow-event', {
        eventType: 'flow-event',
        operation: 'updated',
        entityId: 's-1',
        budgetId: BUDGET_ID,
        itemId: 'i-1',
        timestamp: NOW,
        data: updated,
      });

      expect(stateManager.currentChanges).toHaveLength(1);
      expect(stateManager.currentChanges[0].ver).toBe(2);
    });

    it('item-event.deleted removes by schId+pos', () => {
      const change = createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0 });
      stateManager.setChanges([change]);

      fireSSE('flow-event', {
        eventType: 'flow-event',
        operation: 'deleted',
        entityId: 's-1',
        budgetId: BUDGET_ID,
        itemId: 'i-1',
        timestamp: NOW,
        data: change,
      });

      expect(stateManager.currentChanges).toHaveLength(0);
    });
  });

  // ─── History update ───────────────────────────────────────────

  describe('history update via SSE', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('history event increments historyRefreshTrigger', () => {
      const before = stateManager.historyRefreshCount;

      fireSSE('history', {
        eventType: 'history',
        operation: 'created',
        entityId: 'h-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
      });

      expect(stateManager.historyRefreshCount).toBe(before + 1);
    });
  });

  // ─── Bulk events ──────────────────────────────────────────────

  describe('bulk events', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('bulk event updates multiple entities by type', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Old1', bal: 100 }),
        createTestAccount({ id: 'a-2', nm: 'Old2', bal: 200 }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [
          {
            entityType: 'account',
            entityId: 'a-1',
            data: createTestAccount({
              id: 'a-1',
              nm: 'New1',
              bal: 150,
              ver: 2,
            }),
          },
          {
            entityType: 'account',
            entityId: 'a-2',
            data: createTestAccount({
              id: 'a-2',
              nm: 'New2',
              bal: 250,
              ver: 2,
            }),
          },
        ],
      });

      expect(stateManager.currentAccounts![0].bal).toBe(150);
      expect(stateManager.currentAccounts![1].bal).toBe(250);
    });

    it('bulk event for wrong budget is ignored', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Original' }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: 'different-budget',
        timestamp: NOW,
        changes: [
          {
            entityType: 'account',
            entityId: 'a-1',
            data: createTestAccount({ id: 'a-1', nm: 'Changed' }),
          },
        ],
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Original');
    });

    it('bulk event updates items with date normalization', () => {
      stateManager.setFlows([createTestItem({ id: 'i-1', nm: 'Old' })]);

      const updatedItem = createTestItem({ id: 'i-1', nm: 'New', ver: 2 });
      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [{ entityType: 'flow', entityId: 'i-1', data: updatedItem }],
      });

      expect(stateManager.currentFlows![0].nm).toBe('New');
    });
  });

  // ─── Composite events ─────────────────────────────────────────

  describe('composite events', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('composite delete removes multiple entity types', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1' }),
        createTestItem({ id: 'i-2' }),
      ]);
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1' }),
        createTestAccount({ id: 'a-2' }),
      ]);

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: {
          flows: ['i-1'],
          accounts: ['a-1'],
        },
      });

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('i-2');
      expect(stateManager.currentAccounts).toHaveLength(1);
      expect(stateManager.currentAccounts![0].id).toBe('a-2');
    });

    it('composite update with data upserts items', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1', nm: 'Old', sort: 1 }),
      ]);

      const updatedItem = createTestItem({ id: 'i-1', nm: 'Updated', sort: 1 });
      const newItem = createTestItem({ id: 'i-new', nm: 'New Flow', sort: 2 });

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: { flows: ['i-1', 'i-new'] },
        data: { flows: [updatedItem, newItem] },
      });

      expect(stateManager.currentFlows).toHaveLength(2);
      expect(stateManager.currentFlows!.find((i) => i.id === 'i-1')!.nm).toBe(
        'Updated',
      );
      expect(stateManager.currentFlows!.find((i) => i.id === 'i-new')!.nm).toBe(
        'New Flow',
      );
    });

    it('composite with changeRecords removes matching changes', () => {
      stateManager.setChanges([
        createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0 }),
        createTestChange({ itemId: 'i-2', schId: 's-2', pos: 1 }),
      ]);

      fireSSE('composite', {
        eventType: 'composite',
        // The backend's createCompositeEvent coerces its internal
        // 'flowResolved' label to 'updated' before publishing.
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: { changeRecords: ['i-1|0'] },
        data: {},
      });

      expect(stateManager.currentChanges).toHaveLength(1);
      expect(stateManager.currentChanges[0].itemId).toBe('i-2');
    });

    it('composite confirms optimistic if correlationId matches', () => {
      stateManager.trackOptimistic('corr-comp', {
        entityType: 'flow',
        operation: 'delete',
        entityId: 'i-1',
        rollback: vi.fn(),
      });

      stateManager.setFlows([createTestItem({ id: 'i-2' })]);

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-comp',
        affectedEntities: { flows: ['i-1'] },
      });

      expect(stateManager.hasPendingOptimistic('corr-comp')).toBe(false);
    });

    it('composite for wrong budget is ignored', () => {
      stateManager.setFlows([createTestItem({ id: 'i-1' })]);

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: 'other-budget',
        timestamp: NOW,
        affectedEntities: { flows: ['i-1'] },
      });

      expect(stateManager.currentFlows).toHaveLength(1);
    });

    it('composite with history emits historyItemsRemoved and historyItemsAdded', () => {
      const removedIds: string[][] = [];
      stateManager.historyItemsRemoved$.subscribe((ids) =>
        removedIds.push(ids),
      );

      let addedItems: unknown[] = [];
      stateManager.historyItemsAdded$.subscribe((items) => {
        addedItems = items;
      });

      fireSSE('composite', {
        eventType: 'composite',
        // The backend's createCompositeEvent coerces its internal
        // 'historyUndone' label to 'updated' before publishing.
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: { history: ['h-1', 'h-2'] },
        data: {
          history: [{ id: 'h-3', dt: '2026-01-01', itemNm: 'Test' }],
        },
      });

      // h-1 and h-2 are in affectedEntities but h-3 is in data, so h-1 and h-2 are removed
      expect(removedIds[0]).toEqual(['h-1', 'h-2']);
      // h-3 was in data, so it's added
      expect(addedItems).toHaveLength(1);
    });
  });

  // ─── Reconnection handling ────────────────────────────────────

  describe('reconnection handling', () => {
    it('system.connected emits sseReconnected$', () => {
      let reconnected = false;
      stateManager.sseReconnected$.subscribe(() => {
        reconnected = true;
      });

      fireSSE('system.connected', {});

      expect(reconnected).toBe(true);
    });

    it('system.connected emits budgetRefreshRequired$ if budget selected', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setSelectedBudget(createTestBudget({ id: BUDGET_ID }));

      let refreshRequired = false;
      stateManager.budgetRefreshRequired$.subscribe(() => {
        refreshRequired = true;
      });

      fireSSE('system.connected', {});

      expect(refreshRequired).toBe(true);
    });

    it('system.connected does NOT emit budgetRefreshRequired$ if no budget selected', () => {
      // No budgetId set, no selectedBudget
      let refreshRequired = false;
      stateManager.budgetRefreshRequired$.subscribe(() => {
        refreshRequired = true;
      });

      fireSSE('system.connected', {});

      expect(refreshRequired).toBe(false);
    });
  });

  // ─── Heartbeat stale ──────────────────────────────────────────

  describe('heartbeat stale handling', () => {
    it('system.heartbeatStale resets timestamps but preserves entity data', () => {
      stateManager.setAccounts([createTestAccount({ id: 'a-1' })]);
      stateManager.setCategories([createTestCategory({ id: 'c-1' })]);
      stateManager.setFlows([createTestItem({ id: 'i-1' })]);
      stateManager.setChanges([
        createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0 }),
      ]);

      fireSSE('system.heartbeatStale', {});

      // Entity data is preserved — clearing it caused "no data" bug on Android PWA
      // resume where frozen JS timers fire staleness before visibilitychange.
      expect(stateManager.currentAccounts).not.toBeNull();
      expect(stateManager.currentCategories).not.toBeNull();
      expect(stateManager.currentFlows).not.toBeNull();
      expect(stateManager.currentChanges).toHaveLength(1);
    });
  });

  // ─── Pending events failed ────────────────────────────────────

  describe('pending events failed', () => {
    it('triggers rate-limited refetch when canRefetch returns true', () => {
      stateManager.budgetId = BUDGET_ID;

      let refreshRequired = false;
      stateManager.budgetRefreshRequired$.subscribe(() => {
        refreshRequired = true;
      });

      mockRefetchRateLimiter.canRefetch.mockReturnValue(true);

      fireSSE('system.pendingEventsFailed', {});

      expect(refreshRequired).toBe(true);
      expect(mockRefetchRateLimiter.markRefetched).toHaveBeenCalled();
    });

    it('does NOT refetch when rate limited', () => {
      stateManager.budgetId = BUDGET_ID;

      let refreshRequired = false;
      stateManager.budgetRefreshRequired$.subscribe(() => {
        refreshRequired = true;
      });

      mockRefetchRateLimiter.canRefetch.mockReturnValue(false);

      fireSSE('system.pendingEventsFailed', {});

      expect(refreshRequired).toBe(false);
    });
  });

  // ─── AI quota and icon generation ─────────────────────────────

  describe('AI quota and icon generation events', () => {
    it('ai-quota event emits aiQuotaRefresh$', () => {
      let refreshed = false;
      stateManager.aiQuotaRefresh$.subscribe(() => {
        refreshed = true;
      });

      fireSSE('ai-quota', {
        eventType: 'ai-quota',
        operation: 'updated',
        timestamp: NOW,
        data: {
          percentUsed: 50,
          usedCents: 100,
          limitCents: 200,
          remainingCents: 100,
        },
      });

      expect(refreshed).toBe(true);
    });

    it('icon-generation-progress event emits iconGenerationProgress$', () => {
      let progressEvent: unknown;
      stateManager.iconGenerationProgress$.subscribe((e) => {
        progressEvent = e;
      });

      const event = {
        eventType: 'icon-generation-progress',
        operation: 'progress',
        timestamp: NOW,
        iconSetId: 'is-1',
        iconKey: 'key-1',
        step: 'image-generation',
        status: 'complete',
      };
      fireSSE('icon-generation-progress', event);

      expect(progressEvent).toEqual(event);
    });
  });

  // ─── Event acknowledgment ─────────────────────────────────────

  describe('event acknowledgment', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('processed events with eventId are acknowledged', () => {
      stateManager.setAccounts([createTestAccount({ id: 'a-1', ver: 1 })]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Updated', ver: 2 }),
        metadata: { eventId: 'evt-123' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith('evt-123');
    });

    it('events without eventId metadata are not acknowledged', () => {
      stateManager.setAccounts([createTestAccount({ id: 'a-1', ver: 1 })]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Updated', ver: 2 }),
      });

      expect(mockEventAckService.queueAck).not.toHaveBeenCalled();
    });
  });

  // ─── Bulk version guard (2.2) ─────────────────────────────────

  describe('bulk update version guard', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('bulk event with a stale ver for one entity does not overwrite newer local state, fresh entities still apply', () => {
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Newer Local', ver: 5 }),
        createTestAccount({ id: 'a-2', nm: 'Older Local', ver: 1 }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [
          {
            entityType: 'account',
            entityId: 'a-1',
            data: createTestAccount({ id: 'a-1', nm: 'Stale', ver: 3 }),
          },
          {
            entityType: 'account',
            entityId: 'a-2',
            data: createTestAccount({ id: 'a-2', nm: 'Fresh', ver: 2 }),
          },
        ],
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Newer Local');
      expect(stateManager.currentAccounts![0].ver).toBe(5);
      expect(stateManager.currentAccounts![1].nm).toBe('Fresh');
    });

    it('bulk event with stale item ver leaves the newer local item untouched', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1', nm: 'Newer Local', ver: 4 }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [
          {
            entityType: 'flow',
            entityId: 'i-1',
            data: createTestItem({ id: 'i-1', nm: 'Stale', ver: 2 }),
          },
        ],
      });

      expect(stateManager.currentFlows![0].nm).toBe('Newer Local');
    });

    it('bulk event with stale budget and category vers leaves newer local state untouched', () => {
      stateManager.setBudgets([
        createTestBudget({ id: 'b-1', nm: 'Newer Budget', ver: 5 }),
      ]);
      stateManager.setCategories([
        createTestCategory({ id: 'c-1', nm: 'Newer Category', ver: 5 }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [
          {
            entityType: 'budget',
            entityId: 'b-1',
            data: createTestBudget({ id: 'b-1', nm: 'Stale Budget', ver: 2 }),
          },
          {
            entityType: 'category',
            entityId: 'c-1',
            data: createTestCategory({
              id: 'c-1',
              nm: 'Stale Category',
              ver: 2,
            }),
          },
        ],
      });

      expect(stateManager.currentBudgets![0].nm).toBe('Newer Budget');
      expect(stateManager.currentCategories![0].nm).toBe('Newer Category');
    });

    it('bulk event with stale item-event ver leaves the newer local change untouched', () => {
      stateManager.setChanges([
        createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0, ver: 5 }),
      ]);

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        changes: [
          {
            entityType: 'flow-event',
            entityId: 's-1',
            data: createTestChange({
              itemId: 'i-1',
              schId: 's-1',
              pos: 0,
              ver: 3,
            }),
          },
        ],
      });

      expect(stateManager.currentChanges[0].ver).toBe(5);
    });
  });

  // ─── Clock-skew fix (2.3) ─────────────────────────────────────

  describe('clock-skew safe out-of-order detection', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('refetchCurrentBudget resets lastEventTimestamp to 0, never client time', () => {
      stateManager.lastEventTimestamp = Date.parse('2026-06-10T12:00:00.000Z');

      stateManager.refetchCurrentBudget();

      expect(stateManager.lastEventTimestamp).toBe(0);
    });

    it('after a forced refetch, events with server timestamps older than the device clock still apply', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1', nm: 'Original', ver: 1 }),
      ]);

      // Force a refetch. Before the fix this stamped client Date.now(); on a
      // client clock skewed ahead of the server, every later server event
      // looked out of order and was dropped.
      stateManager.refetchCurrentBudget();

      // Server event with a timestamp in the past relative to the client clock
      const pastServerTime = new Date(Date.now() - 60_000).toISOString();
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: pastServerTime,
        data: createTestItem({ id: 'i-1', nm: 'Server Update', ver: 2 }),
      });

      expect(stateManager.currentFlows![0].nm).toBe('Server Update');
    });

    it('genuinely out-of-order events (older than the last applied SERVER timestamp) still skip after a refetch', () => {
      stateManager.setFlows([
        createTestItem({ id: 'i-1', nm: 'Original', ver: 1 }),
      ]);
      stateManager.refetchCurrentBudget();

      // First server event re-establishes the server high-water mark
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: '2026-06-10T12:00:00.000Z',
        data: createTestItem({ id: 'i-1', nm: 'First Update', ver: 2 }),
      });

      // Older server timestamp arrives afterwards: still skipped
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: '2026-06-10T11:00:00.000Z',
        data: createTestItem({ id: 'i-1', nm: 'Stale Update', ver: 1 }),
      });

      expect(stateManager.currentFlows![0].nm).toBe('First Update');
    });
  });

  // ─── HTTP-response fallback for optimistic creates (2.1) ─────

  describe('optimistic create confirmation orderings', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('HTTP-first: confirmOptimistic replaces temp entity and the later SSE created event is a no-op', () => {
      const tempItem = createTestItem({ id: 'temp-corr-http', nm: 'Temp' });
      stateManager.setFlows([tempItem]);
      stateManager.trackOptimistic('corr-http', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-corr-http',
        rollback: vi.fn(),
      });

      // HTTP response arrives first (SSE down or slower)
      const realItem = createTestItem({ id: 'real-1', nm: 'Real Flow' });
      expect(stateManager.confirmOptimistic('corr-http', realItem)).toBe(true);

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('real-1');
      expect(stateManager.hasPendingOptimistic('corr-http')).toBe(false);

      // SSE event arrives second with the same correlationId: no duplicate
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'created',
        entityId: 'real-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-http',
        data: realItem,
      });

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('real-1');
    });

    it('SSE-first: HTTP confirm afterwards is a no-op (no duplicate, no state re-emit)', () => {
      const tempItem = createTestItem({ id: 'temp-corr-sse', nm: 'Temp' });
      stateManager.setFlows([tempItem]);
      stateManager.trackOptimistic('corr-sse', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-corr-sse',
        rollback: vi.fn(),
      });

      const realItem = createTestItem({ id: 'real-2', nm: 'Real Flow' });
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'created',
        entityId: 'real-2',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        correlationId: 'corr-sse',
        data: realItem,
      });

      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('real-2');

      // HTTP path runs second: pending entry already deleted, so this must be
      // a no-op (returns false, same array reference, no flicker re-apply)
      const itemsAfterSSE = stateManager.currentFlows;
      expect(stateManager.confirmOptimistic('corr-sse', realItem)).toBe(false);
      expect(stateManager.currentFlows).toBe(itemsAfterSSE);
    });
  });

  // ─── ACK of deliberately skipped events (3.4-A) ───────────────

  describe('deliberate-skip event acknowledgment', () => {
    it('wrong-budget entity event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setAccounts([createTestAccount({ id: 'a-1' })]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: 'different-budget',
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Other Budget' }),
        metadata: { eventId: 'evt-wrong-budget' },
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Test Account');
      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-wrong-budget',
      );
    });

    it('out-of-order entity event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setFlows([createTestItem({ id: 'i-1' })]);
      stateManager.lastEventTimestamp = Date.parse('2026-06-10T12:00:00.000Z');

      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: '2026-06-10T11:00:00.000Z',
        data: createTestItem({ id: 'i-1', nm: 'Old Replay', ver: 1 }),
        metadata: { eventId: 'evt-out-of-order' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-out-of-order',
      );
    });

    it('stale-version entity event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setAccounts([
        createTestAccount({ id: 'a-1', nm: 'Current', ver: 5 }),
      ]);

      fireSSE('account', {
        eventType: 'account',
        operation: 'updated',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1', nm: 'Stale', ver: 3 }),
        metadata: { eventId: 'evt-stale' },
      });

      expect(stateManager.currentAccounts![0].nm).toBe('Current');
      expect(mockEventAckService.queueAck).toHaveBeenCalledWith('evt-stale');
    });

    it('entity event arriving before the entity array is loaded is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      // accounts never loaded: currentAccounts is null

      fireSSE('account', {
        eventType: 'account',
        operation: 'created',
        entityId: 'a-1',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        data: createTestAccount({ id: 'a-1' }),
        metadata: { eventId: 'evt-null-array' },
      });

      expect(stateManager.currentAccounts).toBeNull();
      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-null-array',
      );
    });

    it('budget event arriving before budgets are loaded is ACKed', () => {
      // budgets never loaded: currentBudgets is null
      fireSSE('budget', {
        eventType: 'budget',
        operation: 'created',
        entityId: 'b-1',
        timestamp: NOW,
        data: createTestBudget({ id: 'b-1' }),
        metadata: { eventId: 'evt-budgets-null' },
      });

      expect(stateManager.currentBudgets).toBeNull();
      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-budgets-null',
      );
    });

    it('item-event arriving before changes are loaded is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      // changes never loaded: rawChanges is null

      fireSSE('flow-event', {
        eventType: 'flow-event',
        operation: 'created',
        entityId: 's-1',
        budgetId: BUDGET_ID,
        itemId: 'i-1',
        timestamp: NOW,
        data: createTestChange({ itemId: 'i-1', schId: 's-1', pos: 0 }),
        metadata: { eventId: 'evt-changes-null' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-changes-null',
      );
    });

    it('wrong-budget bulk event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: 'different-budget',
        timestamp: NOW,
        changes: [],
        metadata: { eventId: 'evt-bulk-wrong-budget' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-bulk-wrong-budget',
      );
    });

    it('out-of-order bulk event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.lastEventTimestamp = Date.parse('2026-06-10T12:00:00.000Z');

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: '2026-06-10T11:00:00.000Z',
        changes: [],
        metadata: { eventId: 'evt-bulk-out-of-order' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-bulk-out-of-order',
      );
    });

    it('bulk event missing its changes array is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;

      fireSSE('bulk', {
        eventType: 'bulk',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        metadata: { eventId: 'evt-bulk-malformed' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-bulk-malformed',
      );
    });

    it('wrong-budget composite event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: 'different-budget',
        timestamp: NOW,
        affectedEntities: { flows: ['i-1'] },
        metadata: { eventId: 'evt-composite-wrong-budget' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-composite-wrong-budget',
      );
    });

    it('out-of-order composite event is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.lastEventTimestamp = Date.parse('2026-06-10T12:00:00.000Z');

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: BUDGET_ID,
        timestamp: '2026-06-10T11:00:00.000Z',
        affectedEntities: { flows: ['i-1'] },
        metadata: { eventId: 'evt-composite-out-of-order' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-composite-out-of-order',
      );
    });

    it('composite event without affectedEntities is ACKed', () => {
      stateManager.budgetId = BUDGET_ID;

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'deleted',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        metadata: { eventId: 'evt-composite-empty' },
      });

      expect(mockEventAckService.queueAck).toHaveBeenCalledWith(
        'evt-composite-empty',
      );
    });

    it('composite event needing a reload with no entity loader is NOT ACKed (error path)', () => {
      stateManager.budgetId = BUDGET_ID;
      // No entity loader registered: handler cannot process; replay may
      // succeed after initialization, so the event must stay un-ACKed.

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: { flows: ['i-1'] },
        metadata: { eventId: 'evt-composite-no-loader' },
      });

      expect(mockEventAckService.queueAck).not.toHaveBeenCalled();
    });

    it('composite event whose entity reload fails is NOT ACKed (error path)', async () => {
      stateManager.budgetId = BUDGET_ID;
      stateManager.setEntityLoader({
        loadBudgets: vi.fn().mockResolvedValue(undefined),
        loadAccounts: vi.fn().mockResolvedValue(undefined),
        loadCategories: vi.fn().mockResolvedValue(undefined),
        loadFlows: vi.fn().mockRejectedValue(new Error('network down')),
        loadChanges: vi.fn().mockResolvedValue(undefined),
      });

      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      fireSSE('composite', {
        eventType: 'composite',
        operation: 'updated',
        budgetId: BUDGET_ID,
        timestamp: NOW,
        affectedEntities: { flows: ['i-1'] },
        metadata: { eventId: 'evt-composite-reload-failed' },
      });

      // Let the rejected reload promise settle
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockEventAckService.queueAck).not.toHaveBeenCalled();
      consoleError.mockRestore();
    });
  });

  // ─── Out-of-order detection ───────────────────────────────────

  describe('out-of-order event detection', () => {
    beforeEach(() => {
      stateManager.budgetId = BUDGET_ID;
    });

    it('out-of-order event triggers refetch and is ignored', () => {
      let refreshRequired = false;
      stateManager.budgetRefreshRequired$.subscribe(() => {
        refreshRequired = true;
      });

      // First event establishes timestamp
      stateManager.setFlows([createTestItem({ id: 'i-1', nm: 'Original' })]);
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: '2026-02-06T12:00:00.000Z',
        data: createTestItem({ id: 'i-1', nm: 'First Update', ver: 2 }),
      });

      // Second event arrives with EARLIER timestamp (out of order)
      fireSSE('flow', {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: BUDGET_ID,
        timestamp: '2026-02-06T11:00:00.000Z',
        data: createTestItem({ id: 'i-1', nm: 'Stale Update', ver: 1 }),
      });

      expect(refreshRequired).toBe(true);
      // The stale update should NOT be applied
      expect(stateManager.currentFlows![0].nm).toBe('First Update');
    });
  });
});
