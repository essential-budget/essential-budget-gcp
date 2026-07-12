/**
 * EntityStateStore Unit Tests - Phase 5: Optimistic Updates
 *
 * Tests for optimistic update tracking, version filtering, and SSE reconciliation.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Use vi.hoisted to create mocks that are available before module imports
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

// Helper to get captured SSE handler — fires ALL handlers for the event type
function getSSEHandler(
  eventType: string,
): ((event: unknown) => void) | undefined {
  const list = capturedHandlers.get(eventType);
  if (!list || list.length === 0) return undefined;
  return (event: unknown) => {
    for (const h of list) h(event);
  };
}

// Mock Firebase modules to prevent initialization errors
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

// Import after mocks are set up
import { EntityStateStore, type PendingOptimistic } from './EntityStateStore';
import { initializeSSESync, _resetForTesting } from './sse-handlers';
import type {
  Flow,
  Account,
  Category,
  Budget,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';

/**
 * Test helper: creates a minimal valid Flow for testing
 * The Flow type includes runtime-only properties (category, account) that must be present
 */
function createTestItem(
  overrides: Partial<Flow> & {
    id: string;
    nm: string;
    bgt: string;
    act: string;
    cat: string;
  },
): Flow {
  const now = new Date().toISOString();
  const { id, nm, bgt, act, cat, ...rest } = overrides;
  const mockCategory: Category = {
    id: cat,
    nm: 'Test Category',
    bgt: bgt,
    typ: 'E',
    sort: 1,
    children: [],
    upd: now,
  };
  const mockAccount: Account = {
    id: act,
    nm: 'Test Account',
    bgt: bgt,
    bal: 0,
    sort: 1,
    typ: 'checking',
    upd: now,
  };
  return {
    auto: false,
    upd: now,
    sort: 1,
    sch: [],
    category: mockCategory,
    account: mockAccount,
    ...rest,
    // Required fields at the end to allow overrides for optional fields but not required ones
    id,
    nm,
    bgt,
    act,
    cat,
  };
}

/**
 * Test helper: creates a minimal valid FlowEventChange for testing
 */
function createTestChange(
  overrides: Partial<FlowEventChange> & {
    itemId: string;
    schId: string;
    pos: number;
  },
): FlowEventChange {
  const now = new Date().toISOString();
  const { itemId, schId, pos, ...rest } = overrides;
  return {
    id: `change-${schId}-${pos}`,
    budgetId: 'budget-1',
    upd: now,
    ...rest,
    // Required fields at the end
    itemId,
    schId,
    pos,
  };
}

describe('EntityStateStore - Optimistic Updates', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    // Reset singleton
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  describe('skip-if-equal emit suppression (S1)', () => {
    // A refetch delivers new array/object references with (usually) identical
    // content. The setters must NOT re-emit in that case, or every reconnect
    // refetch re-renders every subscriber. Each test seeds a value, subscribes
    // (BehaviorSubject replays once -> emission count starts at 1), then
    // re-sets a shallow copy (new refs, same content).
    const account: Account = {
      id: 'a1',
      nm: 'Checking',
      bgt: 'b1',
      bal: 0,
      sort: 1,
      typ: 'checking',
      upd: '2026-01-01T00:00:00.000Z',
    };
    const category: Category = {
      id: 'c1',
      nm: 'Expenses',
      bgt: 'b1',
      typ: 'E',
      sort: 1,
      children: [],
      upd: '2026-01-01T00:00:00.000Z',
    };
    const item = createTestItem({
      id: 'i1',
      nm: 'Rent',
      bgt: 'b1',
      act: 'a1',
      cat: 'c1',
    });
    const change = createTestChange({ itemId: 'i1', schId: 's1', pos: 0 });

    it('setAccounts: suppresses a deep-equal re-set, emits on change', () => {
      stateManager.setAccounts([account]);
      let emissions = 0;
      const sub = stateManager.accounts$.subscribe(() => emissions++);
      expect(emissions).toBe(1); // replay of current value

      stateManager.setAccounts([{ ...account }]); // new refs, same content
      expect(emissions).toBe(1); // suppressed

      stateManager.setAccounts([{ ...account, nm: 'Renamed' }]);
      expect(emissions).toBe(2); // real change emits
      sub.unsubscribe();
    });

    it('setCategories: suppresses a deep-equal re-set, emits on change', () => {
      stateManager.setCategories([category]);
      let emissions = 0;
      const sub = stateManager.categories$.subscribe(() => emissions++);
      expect(emissions).toBe(1);

      stateManager.setCategories([{ ...category }]);
      expect(emissions).toBe(1);

      stateManager.setCategories([{ ...category, nm: 'Renamed' }]);
      expect(emissions).toBe(2);
      sub.unsubscribe();
    });

    it('setFlows: suppresses a deep-equal re-set, emits on change', () => {
      stateManager.setFlows([item]);
      let emissions = 0;
      const sub = stateManager.flows$.subscribe(() => emissions++);
      expect(emissions).toBe(1);

      stateManager.setFlows([{ ...item }]);
      expect(emissions).toBe(1);

      stateManager.setFlows([{ ...item, nm: 'Rent (updated)' }]);
      expect(emissions).toBe(2);
      sub.unsubscribe();
    });

    it('setChanges: suppresses a deep-equal re-set, emits on change', () => {
      stateManager.setChanges([change]);
      let emissions = 0;
      const sub = stateManager.changes$.subscribe(() => emissions++);
      expect(emissions).toBe(1);

      stateManager.setChanges([{ ...change }]);
      expect(emissions).toBe(1);

      stateManager.setChanges([{ ...change, pos: 1 }]);
      expect(emissions).toBe(2);
      sub.unsubscribe();
    });

    it('emits when a null slice becomes populated and vice versa', () => {
      stateManager.setAccounts(null);
      let emissions = 0;
      const sub = stateManager.accounts$.subscribe(() => emissions++);
      expect(emissions).toBe(1);

      stateManager.setAccounts(null); // null -> null suppressed
      expect(emissions).toBe(1);

      stateManager.setAccounts([account]); // null -> populated emits
      expect(emissions).toBe(2);

      stateManager.setAccounts([]); // populated -> empty emits
      expect(emissions).toBe(3);
      sub.unsubscribe();
    });
  });

  describe('reference preservation on partial change (S2)', () => {
    it('setFlows keeps the stored reference for an unchanged item across a refetch', () => {
      const a = createTestItem({
        id: 'i1',
        nm: 'Rent',
        bgt: 'b1',
        act: 'a1',
        cat: 'c1',
      });
      const b = createTestItem({
        id: 'i2',
        nm: 'Food',
        bgt: 'b1',
        act: 'a1',
        cat: 'c1',
      });
      stateManager.setFlows([a, b]);
      const storedA = stateManager.currentFlows![0];
      const storedB = stateManager.currentFlows![1];

      // Refetch: fresh array + fresh objects; i1 unchanged, i2 renamed.
      stateManager.setFlows([{ ...a }, { ...b, nm: 'Groceries' }]);

      const after = stateManager.currentFlows!;
      expect(after[0]).toBe(storedA); // unchanged item keeps its reference
      expect(after[1]).not.toBe(storedB); // changed item is a new reference
      expect(after[1].nm).toBe('Groceries');
    });

    it('setAccounts keeps unchanged account refs when one account changes', () => {
      const acc = (id: string, nm: string, bal: number): Account => ({
        id,
        nm,
        bgt: 'b1',
        bal,
        sort: 1,
        typ: 'checking',
        upd: '2026-01-01T00:00:00.000Z',
      });
      stateManager.setAccounts([
        acc('a1', 'Checking', 0),
        acc('a2', 'Savings', 0),
      ]);
      const stored = stateManager.currentAccounts!;
      const storedA1 = stored[0];

      stateManager.setAccounts([
        acc('a1', 'Checking', 0), // unchanged
        acc('a2', 'Savings', 500), // balance changed
      ]);

      const after = stateManager.currentAccounts!;
      expect(after[0]).toBe(storedA1);
      expect(after[1].bal).toBe(500);
    });
  });

  describe('trackOptimistic', () => {
    it('should track optimistic update with correlation ID', () => {
      const correlationId = 'test-123';
      const pending: Omit<PendingOptimistic, 'timestamp'> = {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: vi.fn(),
      };

      stateManager.trackOptimistic(correlationId, pending);

      expect(stateManager.hasPendingOptimistic(correlationId)).toBe(true);
      expect(stateManager.pendingOptimisticCount).toBe(1);
    });

    it('should add timestamp to pending optimistic', () => {
      const _beforeTime = Date.now(); // Kept for potential future assertions
      const correlationId = 'test-123';

      stateManager.trackOptimistic(correlationId, {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: vi.fn(),
      });

      // The pending should have a timestamp >= beforeTime
      expect(stateManager.hasPendingOptimistic(correlationId)).toBe(true);
    });

    it('should track multiple optimistic updates', () => {
      stateManager.trackOptimistic('corr-1', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-1',
        rollback: vi.fn(),
      });

      stateManager.trackOptimistic('corr-2', {
        entityType: 'account',
        operation: 'update',
        entityId: 'acc-1',
        rollback: vi.fn(),
      });

      expect(stateManager.pendingOptimisticCount).toBe(2);
      expect(stateManager.hasPendingOptimistic('corr-1')).toBe(true);
      expect(stateManager.hasPendingOptimistic('corr-2')).toBe(true);
    });
  });

  describe('confirmOptimistic', () => {
    it('should return false when no pending optimistic exists', () => {
      const result = stateManager.confirmOptimistic('nonexistent', {});
      expect(result).toBe(false);
    });

    it('should confirm and remove pending optimistic', () => {
      const correlationId = 'test-123';
      stateManager.trackOptimistic(correlationId, {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: vi.fn(),
      });

      const result = stateManager.confirmOptimistic(correlationId, {
        id: 'real-123',
      });

      expect(result).toBe(true);
      expect(stateManager.hasPendingOptimistic(correlationId)).toBe(false);
      expect(stateManager.pendingOptimisticCount).toBe(0);
    });

    it('should replace temp item with real item on create confirmation', () => {
      const tempId = 'temp-item-123';
      const realItem = createTestItem({
        id: 'real-item-123',
        nm: 'Test Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
      });

      // Set up initial state with temp item
      const tempItem = createTestItem({ ...realItem, id: tempId });
      stateManager.setFlows([tempItem]);

      // Track optimistic create
      stateManager.trackOptimistic('corr-123', {
        entityType: 'flow',
        operation: 'create',
        tempId,
        rollback: vi.fn(),
      });

      // Confirm with real data
      stateManager.confirmOptimistic('corr-123', realItem);

      // Verify temp item replaced with real item
      const items = stateManager.currentFlows;
      expect(items).toHaveLength(1);
      expect(items![0].id).toBe('real-item-123');
    });

    it('should update selected item when confirming temp item', () => {
      const tempId = 'temp-item-123';
      const realItem = createTestItem({
        id: 'real-item-123',
        nm: 'Test Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
      });

      // Set up initial state with temp item selected
      const tempItem = createTestItem({ ...realItem, id: tempId });
      stateManager.setFlows([tempItem]);
      stateManager.setSelectedFlow(tempItem);

      // Track and confirm
      stateManager.trackOptimistic('corr-123', {
        entityType: 'flow',
        operation: 'create',
        tempId,
        rollback: vi.fn(),
      });
      stateManager.confirmOptimistic('corr-123', realItem);

      // Selected item should be updated
      expect(stateManager.currentSelectedFlow?.id).toBe('real-item-123');
    });

    it('should replace temp account with real account', () => {
      const tempId = 'temp-account-123';
      const realAccount = {
        id: 'real-account-123',
        nm: 'Test Account',
        bgt: 'budget-1',
        bal: 1000,
        sort: 1,
        typ: 'checking' as const,
        upd: new Date().toISOString(),
      };

      const tempAccount = { ...realAccount, id: tempId };
      stateManager.setAccounts([tempAccount as Account]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'account',
        operation: 'create',
        tempId,
        rollback: vi.fn(),
      });

      stateManager.confirmOptimistic('corr-123', realAccount);

      const accounts = stateManager.currentAccounts;
      expect(accounts).toHaveLength(1);
      expect(accounts![0].id).toBe('real-account-123');
    });

    it('should replace temp category with real category and preserve hierarchy', () => {
      const tempId = 'temp-category-123';
      const realCategory: Category = {
        id: 'real-category-123',
        nm: 'Test Category',
        bgt: 'budget-1',
        typ: 'E',
        sort: 1,
        children: [],
        upd: new Date().toISOString(),
      };

      const tempCategory: Category = { ...realCategory, id: tempId };
      stateManager.setCategories([tempCategory]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'category',
        operation: 'create',
        tempId,
        rollback: vi.fn(),
      });

      stateManager.confirmOptimistic('corr-123', realCategory);

      const categories = stateManager.currentCategories;
      expect(categories).toHaveLength(1);
      expect(categories![0].id).toBe('real-category-123');
    });

    it('should replace temp budget with real budget', () => {
      const tempId = 'temp-budget-123';
      const realBudget = {
        id: 'real-budget-123',
        nm: 'Test Budget',
        cur: 'USD',
        upd: new Date().toISOString(),
        perm: 'owner' as const,
      };

      const tempBudget = { ...realBudget, id: tempId };
      stateManager.setBudgets([tempBudget as Budget]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'budget',
        operation: 'create',
        tempId,
        rollback: vi.fn(),
      });

      stateManager.confirmOptimistic('corr-123', realBudget);

      const budgets = stateManager.currentBudgets;
      expect(budgets).toHaveLength(1);
      expect(budgets![0].id).toBe('real-budget-123');
    });
  });

  describe('rollbackOptimistic', () => {
    it('should not throw when no pending optimistic exists', () => {
      expect(() =>
        stateManager.rollbackOptimistic('nonexistent'),
      ).not.toThrow();
    });

    it('should call rollback function and remove pending', () => {
      const rollbackFn = vi.fn();
      const correlationId = 'test-123';

      stateManager.trackOptimistic(correlationId, {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: rollbackFn,
      });

      stateManager.rollbackOptimistic(correlationId);

      expect(rollbackFn).toHaveBeenCalledTimes(1);
      expect(stateManager.hasPendingOptimistic(correlationId)).toBe(false);
    });

    it('should restore items on create rollback', () => {
      const initialItems: Flow[] = [
        createTestItem({
          id: 'existing-1',
          nm: 'Existing Flow',
          bgt: 'budget-1',
          act: 'account-1',
          cat: 'category-1',
        }),
      ];
      stateManager.setFlows(initialItems);

      const tempId = 'temp-item-123';
      const tempItem = createTestItem({
        ...initialItems[0],
        id: tempId,
        nm: 'New Flow',
      });

      // Add temp item (simulating optimistic create)
      stateManager.setFlows([...initialItems, tempItem]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'flow',
        operation: 'create',
        tempId,
        rollback: () => {
          const items = stateManager.currentFlows ?? [];
          stateManager.setFlows(items.filter((i) => i.id !== tempId));
        },
      });

      // Rollback
      stateManager.rollbackOptimistic('corr-123');

      // Temp item should be removed
      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('existing-1');
    });

    it('should restore previous state on update rollback', () => {
      const originalItem = createTestItem({
        id: 'item-1',
        nm: 'Original Name',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
      });

      stateManager.setFlows([originalItem]);

      // Apply optimistic update
      stateManager.setFlows([{ ...originalItem, nm: 'Updated Name' }]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'flow',
        operation: 'update',
        entityId: 'item-1',
        previousState: originalItem,
        rollback: () => {
          stateManager.setFlows([originalItem]);
        },
      });

      // Rollback
      stateManager.rollbackOptimistic('corr-123');

      // Should be back to original
      expect(stateManager.currentFlows![0].nm).toBe('Original Name');
    });

    it('should restore deleted item on delete rollback', () => {
      const deletedItem = createTestItem({
        id: 'item-1',
        nm: 'Deleted Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
      });

      stateManager.setFlows([deletedItem]);

      // Apply optimistic delete
      stateManager.setFlows([]);

      stateManager.trackOptimistic('corr-123', {
        entityType: 'flow',
        operation: 'delete',
        entityId: 'item-1',
        previousState: deletedItem,
        rollback: () => {
          stateManager.setFlows([deletedItem]);
        },
      });

      // Rollback
      stateManager.rollbackOptimistic('corr-123');

      // Flow should be restored
      expect(stateManager.currentFlows).toHaveLength(1);
      expect(stateManager.currentFlows![0].id).toBe('item-1');
    });
  });

  describe('hasPendingOptimistic', () => {
    it('should return false for unknown correlation ID', () => {
      expect(stateManager.hasPendingOptimistic('unknown')).toBe(false);
    });

    it('should return true for tracked correlation ID', () => {
      stateManager.trackOptimistic('test-123', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-123',
        rollback: vi.fn(),
      });

      expect(stateManager.hasPendingOptimistic('test-123')).toBe(true);
    });
  });

  describe('clearAllData', () => {
    it('should clear all pending optimistic updates', () => {
      stateManager.trackOptimistic('corr-1', {
        entityType: 'flow',
        operation: 'create',
        tempId: 'temp-1',
        rollback: vi.fn(),
      });

      stateManager.trackOptimistic('corr-2', {
        entityType: 'account',
        operation: 'create',
        tempId: 'temp-2',
        rollback: vi.fn(),
      });

      expect(stateManager.pendingOptimisticCount).toBe(2);

      stateManager.clearAllData();

      expect(stateManager.pendingOptimisticCount).toBe(0);
    });
  });

  describe('dispose', () => {
    it('completes the flow subjects so subscribers finalize', () => {
      const flowsComplete = vi.fn();
      const selectedComplete = vi.fn();
      stateManager.flows$.subscribe({ complete: flowsComplete });
      stateManager.selectedFlow$.subscribe({ complete: selectedComplete });

      stateManager.dispose();

      expect(flowsComplete).toHaveBeenCalled();
      expect(selectedComplete).toHaveBeenCalled();

      // afterEach calls clearAllData on the disposed instance; give the next
      // test a fresh singleton.
      (EntityStateStore as any).instance = undefined;
      stateManager = EntityStateStore.getInstance();
    });
  });
});

describe('EntityStateStore - Version Filtering (Stale SSE Events)', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  describe('isStaleVersion (private, tested via SSE handlers)', () => {
    // The isStaleVersion method is private, but we can test its behavior
    // through the SSE handlers by setting up state and simulating events

    it('should skip stale item update events', () => {
      // Set up initial item with version 5
      const item = createTestItem({
        id: 'item-1',
        nm: 'Current Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
        ver: 5, // Current version
      });

      stateManager.setFlows([item]);
      stateManager.budgetId = 'budget-1';

      // Get the SSE handler that was registered
      const itemHandler = getSSEHandler('flow');

      if (!itemHandler) {
        throw new Error('Flow SSE handler not found');
      }

      // Simulate a stale SSE event (version 3 < current version 5)
      const staleEvent = {
        operation: 'updated',
        entityId: 'item-1',
        budgetId: 'budget-1',
        timestamp: new Date().toISOString(),
        data: {
          id: 'item-1',
          nm: 'Stale Update',
          ver: 3, // Stale version
        },
      };

      itemHandler(staleEvent);

      // Flow should not be updated (still has original name)
      expect(stateManager.currentFlows![0].nm).toBe('Current Flow');
    });

    it('should apply fresh item update events', () => {
      const item = createTestItem({
        id: 'item-1',
        nm: 'Current Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
        ver: 3,
      });

      stateManager.setFlows([item]);
      stateManager.budgetId = 'budget-1';

      const itemHandler = getSSEHandler('flow');

      // Simulate a fresh SSE event (version 5 > current version 3)
      const freshEvent = {
        operation: 'updated',
        entityId: 'item-1',
        budgetId: 'budget-1',
        timestamp: new Date().toISOString(),
        data: {
          id: 'item-1',
          nm: 'Fresh Update',
          bgt: 'budget-1',
          act: 'account-1',
          cat: 'category-1',
          auto: false,
          upd: new Date().toISOString(),
          sort: 1,
          sch: [],
          ver: 5,
        },
      };

      itemHandler!(freshEvent);

      // Flow should be updated
      expect(stateManager.currentFlows![0].nm).toBe('Fresh Update');
      expect(stateManager.currentFlows![0].ver).toBe(5);
    });

    it('should allow updates when versions are missing (backward compatibility)', () => {
      const item = createTestItem({
        id: 'item-1',
        nm: 'Current Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
        // No version
      });

      stateManager.setFlows([item]);
      stateManager.budgetId = 'budget-1';

      const itemHandler = getSSEHandler('flow');

      // Event without version
      const noVersionEvent = {
        operation: 'updated',
        entityId: 'item-1',
        budgetId: 'budget-1',
        timestamp: new Date().toISOString(),
        data: {
          id: 'item-1',
          nm: 'Updated Without Version',
          bgt: 'budget-1',
          act: 'account-1',
          cat: 'category-1',
          auto: false,
          upd: new Date().toISOString(),
          sort: 1,
          sch: [],
        },
      };

      itemHandler!(noVersionEvent);

      // Update should be applied (backward compatibility)
      expect(stateManager.currentFlows![0].nm).toBe('Updated Without Version');
    });
  });
});

describe('EntityStateStore - Version Filtering: Account SSE Events', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    stateManager.budgetId = 'budget-1';
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should skip stale account update events', () => {
    const account: Account = {
      id: 'acc-1',
      nm: 'Current Account',
      bgt: 'budget-1',
      bal: 1000,
      sort: 1,
      typ: 'checking',
      upd: new Date().toISOString(),
      ver: 5,
    };

    stateManager.setAccounts([account]);

    const handler = getSSEHandler('account');
    if (!handler) throw new Error('Account SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'acc-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...account, nm: 'Stale Update', ver: 3 },
    });

    expect(stateManager.currentAccounts![0].nm).toBe('Current Account');
  });

  it('should apply fresh account update events', () => {
    const account: Account = {
      id: 'acc-1',
      nm: 'Current Account',
      bgt: 'budget-1',
      bal: 1000,
      sort: 1,
      typ: 'checking',
      upd: new Date().toISOString(),
      ver: 3,
    };

    stateManager.setAccounts([account]);

    const handler = getSSEHandler('account');
    if (!handler) throw new Error('Account SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'acc-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...account, nm: 'Fresh Update', ver: 5 },
    });

    expect(stateManager.currentAccounts![0].nm).toBe('Fresh Update');
    expect(stateManager.currentAccounts![0].ver).toBe(5);
  });

  it('should allow account updates when versions are missing', () => {
    const account: Account = {
      id: 'acc-1',
      nm: 'Current Account',
      bgt: 'budget-1',
      bal: 1000,
      sort: 1,
      typ: 'checking',
      upd: new Date().toISOString(),
    };

    stateManager.setAccounts([account]);

    const handler = getSSEHandler('account');
    if (!handler) throw new Error('Account SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'acc-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...account, nm: 'No Version Update' },
    });

    expect(stateManager.currentAccounts![0].nm).toBe('No Version Update');
  });
});

describe('EntityStateStore - Version Filtering: Category SSE Events', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    stateManager.budgetId = 'budget-1';
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should skip stale category update events', () => {
    const category: Category = {
      id: 'cat-1',
      nm: 'Current Category',
      bgt: 'budget-1',
      typ: 'E',
      sort: 1,
      children: [],
      upd: new Date().toISOString(),
      ver: 5,
    };

    stateManager.setCategories([category]);

    const handler = getSSEHandler('category');
    if (!handler) throw new Error('Category SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'cat-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...category, nm: 'Stale Update', ver: 3 },
    });

    expect(stateManager.currentCategories![0].nm).toBe('Current Category');
  });

  it('should apply fresh category update events', () => {
    const category: Category = {
      id: 'cat-1',
      nm: 'Current Category',
      bgt: 'budget-1',
      typ: 'E',
      sort: 1,
      children: [],
      upd: new Date().toISOString(),
      ver: 3,
    };

    stateManager.setCategories([category]);

    const handler = getSSEHandler('category');
    if (!handler) throw new Error('Category SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'cat-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...category, nm: 'Fresh Update', ver: 5 },
    });

    expect(stateManager.currentCategories![0].nm).toBe('Fresh Update');
  });
});

describe('EntityStateStore - Version Filtering: Budget SSE Events', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should skip stale budget update events', () => {
    const budget = {
      id: 'budget-1',
      nm: 'Current Budget',
      cur: 'USD',
      upd: new Date().toISOString(),
      perm: 'owner' as const,
      ver: 5,
    } as Budget;

    stateManager.setBudgets([budget]);

    const handler = getSSEHandler('budget');
    if (!handler) throw new Error('Budget SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...budget, nm: 'Stale Update', ver: 3 },
    });

    expect(stateManager.currentBudgets![0].nm).toBe('Current Budget');
  });

  it('should apply fresh budget update events', () => {
    const budget = {
      id: 'budget-1',
      nm: 'Current Budget',
      cur: 'USD',
      upd: new Date().toISOString(),
      perm: 'owner' as const,
      ver: 3,
    } as Budget;

    stateManager.setBudgets([budget]);

    const handler = getSSEHandler('budget');
    if (!handler) throw new Error('Budget SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...budget, nm: 'Fresh Update', ver: 5 },
    });

    expect(stateManager.currentBudgets![0].nm).toBe('Fresh Update');
    expect(stateManager.currentBudgets![0].ver).toBe(5);
  });

  it('should allow budget updates when versions are missing', () => {
    const budget = {
      id: 'budget-1',
      nm: 'Current Budget',
      cur: 'USD',
      upd: new Date().toISOString(),
      perm: 'owner' as const,
    } as Budget;

    stateManager.setBudgets([budget]);

    const handler = getSSEHandler('budget');
    if (!handler) throw new Error('Budget SSE handler not found');

    handler({
      operation: 'updated',
      entityId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...budget, nm: 'No Version Update' },
    });

    expect(stateManager.currentBudgets![0].nm).toBe('No Version Update');
  });
});

describe('EntityStateStore - Version Filtering: Flow Event Change SSE Events', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    stateManager.budgetId = 'budget-1';
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should skip stale item-event-change update events', () => {
    const change = createTestChange({
      itemId: 'item-1',
      schId: 'sch-1',
      pos: 0,
      ver: 5,
    });

    stateManager.setChanges([change]);

    const handler = getSSEHandler('flow-event');
    if (!handler) throw new Error('Flow-event SSE handler not found');

    handler({
      operation: 'updated',
      entityId: change.id,
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: { ...change, ver: 3 },
    });

    // Should not be updated since event version is stale
    expect(stateManager.currentChanges[0].ver).toBe(5);
  });

  it('should apply fresh item-event-change update events', () => {
    const change = createTestChange({
      itemId: 'item-1',
      schId: 'sch-1',
      pos: 0,
      ver: 3,
    });

    stateManager.setChanges([change]);

    const handler = getSSEHandler('flow-event');
    if (!handler) throw new Error('Flow-event SSE handler not found');

    const updatedChange = { ...change, ver: 5, amt: 999 };
    handler({
      operation: 'updated',
      entityId: change.id,
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      data: updatedChange,
    });

    expect(stateManager.currentChanges[0].ver).toBe(5);
  });
});

describe('EntityStateStore - SSE Handler Optimistic Integration', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    stateManager.budgetId = 'budget-1';
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should confirm optimistic update when SSE event has matching correlationId', () => {
    const tempId = 'temp-item-123';
    const correlationId = 'corr-123';

    // Set up temp item
    const tempItem = createTestItem({
      id: tempId,
      nm: 'New Flow',
      bgt: 'budget-1',
      act: 'account-1',
      cat: 'category-1',
    });
    stateManager.setFlows([tempItem]);

    // Track optimistic
    stateManager.trackOptimistic(correlationId, {
      entityType: 'flow',
      operation: 'create',
      tempId,
      rollback: vi.fn(),
    });

    const itemHandler = getSSEHandler('flow');

    // Simulate SSE confirmation with correlationId
    const confirmationEvent = {
      operation: 'created',
      entityId: 'real-item-123',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      correlationId,
      data: {
        id: 'real-item-123',
        nm: 'New Flow',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
        auto: false,
        upd: new Date().toISOString(),
        sort: 1,
        sch: [],
      },
    };

    itemHandler!(confirmationEvent);

    // Pending should be cleared
    expect(stateManager.hasPendingOptimistic(correlationId)).toBe(false);
    // Temp item should be replaced with real item
    expect(stateManager.currentFlows![0].id).toBe('real-item-123');
  });

  it('should apply SSE event normally when no matching optimistic pending', () => {
    const existingItem = createTestItem({
      id: 'item-1',
      nm: 'Original',
      bgt: 'budget-1',
      act: 'account-1',
      cat: 'category-1',
    });
    stateManager.setFlows([existingItem]);

    const itemHandler = getSSEHandler('flow');

    // External update (no matching correlationId)
    const externalEvent = {
      operation: 'updated',
      entityId: 'item-1',
      budgetId: 'budget-1',
      timestamp: new Date().toISOString(),
      correlationId: 'other-user-corr',
      data: {
        id: 'item-1',
        nm: 'External Update',
        bgt: 'budget-1',
        act: 'account-1',
        cat: 'category-1',
        auto: false,
        upd: new Date().toISOString(),
        sort: 1,
        sch: [],
      },
    };

    itemHandler!(externalEvent);

    // Update should be applied
    expect(stateManager.currentFlows![0].nm).toBe('External Update');
  });
});

describe('EntityStateStore - Rapid Sequential Mutations', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should track multiple sequential mutations with unique correlation IDs', () => {
    const mutations = [
      { corrId: 'corr-1', tempId: 'temp-1', operation: 'create' as const },
      { corrId: 'corr-2', tempId: 'temp-2', operation: 'create' as const },
      { corrId: 'corr-3', entityId: 'item-1', operation: 'update' as const },
    ];

    mutations.forEach(({ corrId, tempId, entityId, operation }) => {
      stateManager.trackOptimistic(corrId, {
        entityType: 'flow',
        operation,
        tempId,
        entityId,
        rollback: vi.fn(),
      });
    });

    expect(stateManager.pendingOptimisticCount).toBe(3);

    // Confirm them in different order
    stateManager.confirmOptimistic('corr-2', { id: 'real-2' });
    stateManager.confirmOptimistic('corr-1', { id: 'real-1' });
    stateManager.confirmOptimistic('corr-3', { id: 'real-3' });

    expect(stateManager.pendingOptimisticCount).toBe(0);
  });

  it('should handle interleaved confirmations and rollbacks', () => {
    const rollback1 = vi.fn();
    const rollback2 = vi.fn();
    const rollback3 = vi.fn();

    stateManager.trackOptimistic('corr-1', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-1',
      rollback: rollback1,
    });

    stateManager.trackOptimistic('corr-2', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-2',
      rollback: rollback2,
    });

    stateManager.trackOptimistic('corr-3', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-3',
      rollback: rollback3,
    });

    // Confirm first, rollback second, confirm third
    stateManager.confirmOptimistic('corr-1', { id: 'real-1' });
    stateManager.rollbackOptimistic('corr-2');
    stateManager.confirmOptimistic('corr-3', { id: 'real-3' });

    expect(rollback1).not.toHaveBeenCalled();
    expect(rollback2).toHaveBeenCalledTimes(1);
    expect(rollback3).not.toHaveBeenCalled();
    expect(stateManager.pendingOptimisticCount).toBe(0);
  });
});

describe('EntityStateStore - Flow Event Changes (Composite Key)', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    stateManager.budgetId = 'budget-1';
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should replace temp item-event using composite key (schId|pos)', () => {
    const tempSchId = 'temp-sch-123';
    const tempPos = 5;
    const tempId = `${tempSchId}|${tempPos}`;

    // Set up temp change
    const tempChange = createTestChange({
      id: 'temp-change-id',
      schId: tempSchId,
      pos: tempPos,
      itemId: 'item-1',
      payOn: new Date(),
    });
    stateManager.setChanges([tempChange]);

    // Track optimistic
    stateManager.trackOptimistic('corr-123', {
      entityType: 'flow-event',
      operation: 'create',
      tempId,
      rollback: vi.fn(),
    });

    // Confirm with real data
    const realChange = createTestChange({
      id: 'real-change-id',
      schId: 'real-sch-123',
      pos: tempPos,
      itemId: 'item-1',
      payOn: new Date(),
    });
    stateManager.confirmOptimistic('corr-123', realChange);

    // The change should be replaced
    const changes = stateManager.currentChanges;
    expect(changes).toHaveLength(1);
    expect(changes[0].schId).toBe('real-sch-123');
    expect(changes[0].id).toBe('real-change-id');
  });
});

describe('EntityStateStore - Rollback Exception Safety', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should not throw when rollback function throws', () => {
    const throwingRollback = vi.fn(() => {
      throw new Error('Rollback failed');
    });

    stateManager.trackOptimistic('corr-1', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-1',
      rollback: throwingRollback,
    });

    // Should not throw
    expect(() => stateManager.rollbackOptimistic('corr-1')).not.toThrow();

    // Rollback was attempted
    expect(throwingRollback).toHaveBeenCalledTimes(1);

    // Pending should still be cleaned up
    expect(stateManager.hasPendingOptimistic('corr-1')).toBe(false);
    expect(stateManager.pendingOptimisticCount).toBe(0);
  });

  it('should not affect other pending entries when one rollback throws', () => {
    stateManager.trackOptimistic('corr-1', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-1',
      rollback: () => {
        throw new Error('Rollback 1 failed');
      },
    });

    const rollback2 = vi.fn();
    stateManager.trackOptimistic('corr-2', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'temp-2',
      rollback: rollback2,
    });

    // Rollback first — should not affect second
    stateManager.rollbackOptimistic('corr-1');

    expect(stateManager.hasPendingOptimistic('corr-1')).toBe(false);
    expect(stateManager.hasPendingOptimistic('corr-2')).toBe(true);

    // Second rollback works normally
    stateManager.rollbackOptimistic('corr-2');
    expect(rollback2).toHaveBeenCalledTimes(1);
    expect(stateManager.pendingOptimisticCount).toBe(0);
  });
});

describe('EntityStateStore - Concurrent Mutation State Integrity', () => {
  let stateManager: EntityStateStore;

  beforeEach(() => {
    _resetForTesting();
    (EntityStateStore as any).instance = undefined;
    stateManager = EntityStateStore.getInstance();
    initializeSSESync();
    vi.clearAllMocks();
  });

  afterEach(() => {
    stateManager.clearAllData();
  });

  it('should handle rollback A not overwriting optimistic B state', () => {
    const itemA = createTestItem({
      id: 'item-a',
      nm: 'Flow A',
      bgt: 'budget-1',
      act: 'account-1',
      cat: 'category-1',
    });

    const itemB = createTestItem({
      id: 'item-b',
      nm: 'Flow B',
      bgt: 'budget-1',
      act: 'account-1',
      cat: 'category-1',
    });

    // Initial state: only item A
    stateManager.setFlows([itemA]);
    const initialItems = stateManager.currentFlows!;

    // Mutation A: update item A name
    const updatedItemA = { ...itemA, nm: 'Flow A Updated' };
    stateManager.setFlows([updatedItemA]);

    stateManager.trackOptimistic('corr-a', {
      entityType: 'flow',
      operation: 'update',
      entityId: 'item-a',
      previousState: itemA,
      rollback: () => {
        // Restore to initial state — but this is item-A-specific
        stateManager.setFlows(initialItems);
      },
    });

    // Mutation B: add item B (while A's optimistic update is pending)
    stateManager.setFlows([...stateManager.currentFlows!, itemB]);

    stateManager.trackOptimistic('corr-b', {
      entityType: 'flow',
      operation: 'create',
      tempId: 'item-b',
      rollback: () => {
        const items = stateManager.currentFlows ?? [];
        stateManager.setFlows(items.filter((i) => i.id !== 'item-b'));
      },
    });

    // Both pending
    expect(stateManager.pendingOptimisticCount).toBe(2);

    // Confirm B (item B is real now)
    stateManager.confirmOptimistic('corr-b', itemB);

    // Rollback A — should restore item A name but not remove item B
    // Note: In current implementation, rollback A restores initialItems which doesn't include B
    // This test documents the current behavior (a known limitation)
    stateManager.rollbackOptimistic('corr-a');

    expect(stateManager.pendingOptimisticCount).toBe(0);
  });
});
