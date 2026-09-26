/**
 * Entity API Service Optimistic Update Tests
 *
 * Tests that entity API services properly:
 * - Apply optimistic updates before API calls
 * - Register SSE tracking via trackOptimistic/executeMutation
 * - Roll back state on errors
 * - Pass correlationId to API calls
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock dependencies with vi.hoisted
const { mockApiClient, mockStateManager, mockEnhancedMutation, validation } =
  vi.hoisted(() => ({
    mockApiClient: {
      request: vi.fn(),
      getInstance: vi.fn(),
    },
    mockStateManager: {
      budgetId: 'budget-1',
      currentFlows: [] as any[],
      currentAccounts: [] as any[],
      currentCategories: [] as any[],
      currentSelectedFlow: null as any,
      currentSelectedAccount: null as any,
      currentSelectedCategory: null as any,
      setFlows: vi.fn(),
      setAccounts: vi.fn(),
      setCategories: vi.fn(),
      setChanges: vi.fn(),
      setSelectedFlow: vi.fn(),
      setSelectedAccount: vi.fn(),
      setSelectedCategory: vi.fn(),
      setSelectedBudget: vi.fn(),
      setSelectedHistoryItem: vi.fn(),
      hydrateServerFlows: vi.fn(),
      registerOptimisticPositionOp: vi.fn(),
      clearOptimisticPositionOp: vi.fn(),
      trackOptimistic: vi.fn(),
      upsertAccountsIfNewer: vi.fn(),
      rollbackOptimisticAccounts: vi.fn(),
      hasPendingOptimistic: vi.fn().mockReturnValue(false),
      confirmOptimistic: vi.fn(),
      rollbackOptimistic: vi.fn(),
      getInstance: vi.fn(),
    },
    mockEnhancedMutation: {
      executeMutation: vi.fn(),
    },
    // Controllable schema verdict so tests can drive validation failures.
    validation: {
      ok: true as boolean,
      issues: [] as Array<{ path: string[]; message: string }>,
    },
  }));

vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

vi.mock('../ApiClient', () => ({
  ApiClient: {
    getInstance: () => mockApiClient,
  },
}));

vi.mock('../EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => mockStateManager,
  },
}));

vi.mock('@eb-app/sse-client', () => ({
  MutationPipeline: class {
    executeMutation = mockEnhancedMutation.executeMutation;
  },
}));

// Mock Zod schemas; the verdict is controllable via the hoisted `validation`
// flag (default: pass).
vi.mock('@my-eb-app/shared/schemas', () => {
  const schemaVerdict = () =>
    validation.ok
      ? { success: true }
      : { success: false, error: { issues: validation.issues } };
  return {
    FlowSchema: {
      omit: () => ({
        extend: () => ({
          partial: () => ({
            safeParse: schemaVerdict,
          }),
        }),
      }),
    },
    UpdateFlowSchema: { safeParse: schemaVerdict },
    CreateBudgetSchema: { safeParse: () => ({ success: true }) },
    UpdateBudgetSchema: { safeParse: () => ({ success: true }) },
    AccountSchema: { safeParse: () => ({ success: true }) },
    UpdateAccountSchema: { safeParse: () => ({ success: true }) },
    CategorySchema: { safeParse: () => ({ success: true }) },
    UpdateCategorySchema: { safeParse: () => ({ success: true }) },
    ScheduleBaseSchema: {},
  };
});

vi.mock('@my-eb-app/shared', () => ({
  DateUtils: {
    toDateAtNoon: vi.fn((d: any) => d),
  },
}));

// DELIBERATELY imported from the LEGACY module path/name: proves the

import { FlowApiService } from './FlowApiService';
import { AccountApiService } from './AccountApiService';
import { CategoryApiService } from './CategoryApiService';
import { BudgetApiService } from './BudgetApiService';

describe('FlowApiService - Optimistic Updates', () => {
  let flowService: FlowApiService;

  beforeEach(() => {
    validation.ok = true;
    validation.issues = [];
    (FlowApiService as any).instance = undefined;
    flowService = FlowApiService.getInstance();
    vi.clearAllMocks();

    mockStateManager.budgetId = 'budget-1';
    mockStateManager.currentFlows = [
      {
        id: 'item-1',
        nm: 'Test Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '2024-01-01',
        auto: false,
        sort: 1,
        sch: [],
      },
    ];
    mockStateManager.currentSelectedFlow = null;
  });

  describe('createItem with optimistic updates', () => {
    it('adds temp item to state immediately when optimistic=true', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };

      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      // Should have added temp item to state
      expect(mockStateManager.setFlows).toHaveBeenCalled();
      const firstCall = mockStateManager.setFlows.mock.calls[0][0];
      const tempItem = firstCall.find((i: any) => i.id.startsWith('temp-'));
      expect(tempItem).toBeDefined();
      expect(tempItem.nm).toBe('New Item');
    });

    it('registers SSE tracking with trackOptimistic', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockStateManager.trackOptimistic).toHaveBeenCalledWith(
        'corr-123',
        expect.objectContaining({
          entityType: 'flow',
          operation: 'create',
          tempId: 'temp-corr-123',
        }),
      );
    });

    it('passes correlationId to API client', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockApiClient.request).toHaveBeenCalledWith(
        'POST',
        '/api/budgets/budget-1/flows',
        expect.anything(),
        { correlationId: 'corr-123' },
      );
    });

    it('trackOptimistic rollback removes temp item', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-456',
      });

      // Execute the rollback function that was registered
      const rollbackFn =
        mockStateManager.trackOptimistic.mock.calls[0][1].rollback;
      mockStateManager.currentFlows = [
        ...mockStateManager.currentFlows,
        { id: 'temp-corr-456', nm: 'New Item' },
      ];
      rollbackFn();

      // Rollback should remove the temp item
      const lastCallItems = mockStateManager.setFlows.mock.lastCall![0];
      expect(
        lastCallItems.find((i: any) => i.id === 'temp-corr-456'),
      ).toBeUndefined();
    });

    it('confirms the pending optimistic entry from the HTTP response when SSE has not arrived (HTTP-first)', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      const created = { ...newItem, id: 'real-1' };
      mockApiClient.request.mockResolvedValue(created);
      mockStateManager.hasPendingOptimistic.mockReturnValue(true);

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockStateManager.hasPendingOptimistic).toHaveBeenCalledWith(
        'corr-123',
      );
      expect(mockStateManager.confirmOptimistic).toHaveBeenCalledWith(
        'corr-123',
        created,
      );
    });

    it('does not re-confirm when the SSE event already confirmed (SSE-first)', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });
      mockStateManager.hasPendingOptimistic.mockReturnValue(false);

      await flowService.createFlow(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
    });

    it('does not confirm on the non-optimistic path', async () => {
      const newItem = {
        id: '',
        nm: 'New Item',
        bgt: 'budget-1',
        act: 'acc-1',
        cat: 'cat-1',
        upd: '',
        auto: false,
        sort: 1,
        sch: [],
      };
      mockApiClient.request.mockResolvedValue({ ...newItem, id: 'real-1' });
      mockStateManager.hasPendingOptimistic.mockReturnValue(true);

      await flowService.createFlow(newItem as any);

      expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
    });
  });

  describe('updateItem via executeMutation', () => {
    it('calls executeMutation with correct entity key', async () => {
      mockEnhancedMutation.executeMutation.mockResolvedValue(undefined);

      await flowService.updateFlow('item-1', { nm: 'Updated' });

      expect(mockEnhancedMutation.executeMutation).toHaveBeenCalledWith(
        'flow',
        'budget:budget-1:flow:item-1',
        expect.objectContaining({
          operation: 'update-flow:item-1',
        }),
      );
    });

    it('optimisticUpdate callback updates state', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await flowService.updateFlow('item-1', { nm: 'Updated Name' });

      expect(mockStateManager.setFlows).toHaveBeenCalled();
      const updatedItems = mockStateManager.setFlows.mock.calls[0][0];
      expect(updatedItems[0].nm).toBe('Updated Name');
    });

    it('rollback callback restores previous state', async () => {
      const originalItems = [...mockStateManager.currentFlows];

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await flowService.updateFlow('item-1', { nm: 'Updated Name' });

      // Rollback should restore original state
      const lastCall = mockStateManager.setFlows.mock.lastCall![0];
      expect(lastCall).toEqual(originalItems);
    });

    it('re-selects the updated flow optimistically and restores it on rollback when it is selected', async () => {
      mockStateManager.currentSelectedFlow = mockStateManager.currentFlows[0];
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await flowService.updateFlow('item-1', { nm: 'Updated Name' });

      // Optimistic pass selects the updated copy...
      expect(mockStateManager.setSelectedFlow.mock.calls[0][0].nm).toBe(
        'Updated Name',
      );
      // ...and rollback restores the pre-update selection.
      expect(mockStateManager.setSelectedFlow.mock.lastCall![0]).toBe(
        mockStateManager.currentSelectedFlow,
      );
    });
  });

  describe('deleteItem via executeMutation', () => {
    it('optimisticUpdate removes item from state', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await flowService.deleteFlow('item-1');

      expect(mockStateManager.setFlows).toHaveBeenCalledWith([]);
    });

    it('clears selected item if it was the deleted one', async () => {
      mockStateManager.currentSelectedFlow = { id: 'item-1', nm: 'Test' };

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await flowService.deleteFlow('item-1');

      expect(mockStateManager.setSelectedFlow).toHaveBeenCalledWith(null);
    });

    it('rollback restores deleted item', async () => {
      const originalItems = [...mockStateManager.currentFlows];

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await flowService.deleteFlow('item-1');

      const lastCall = mockStateManager.setFlows.mock.lastCall![0];
      expect(lastCall).toEqual(originalItems);
    });

    it('rollback re-selects the deleted flow when it was selected', async () => {
      mockStateManager.currentSelectedFlow = mockStateManager.currentFlows[0];

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await flowService.deleteFlow('item-1');

      // Optimistic pass cleared the selection; rollback restores it.
      expect(mockStateManager.setSelectedFlow).toHaveBeenCalledWith(null);
      expect(mockStateManager.setSelectedFlow.mock.lastCall![0]).toBe(
        mockStateManager.currentSelectedFlow,
      );
    });

    it('throws synchronously without contacting the API when id is empty', async () => {
      await expect(flowService.deleteFlow('')).rejects.toThrow(
        'deleteFlow requires a flow id',
      );
      expect(mockEnhancedMutation.executeMutation).not.toHaveBeenCalled();
      expect(mockApiClient.request).not.toHaveBeenCalled();
    });
  });

  describe('loadFlows', () => {
    it('clears the flows and logs when the fetch fails for the current budget', async () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      mockApiClient.request.mockRejectedValue(new Error('network down'));

      await flowService.loadFlows();

      expect(mockStateManager.setFlows).toHaveBeenCalledWith([]);
      expect(consoleError).toHaveBeenCalledWith(
        'Failed to load flows:',
        expect.any(Error),
      );
      consoleError.mockRestore();
    });

    it('hydrates the store from the flows response key', async () => {
      const serverFlows = [{ id: 'item-9', nm: 'Server Flow' }];
      mockApiClient.request.mockResolvedValue({ flows: serverFlows });

      await flowService.loadFlows();

      expect(mockApiClient.request).toHaveBeenCalledWith(
        'GET',
        '/api/budgets/budget-1/flows',
      );
      expect(mockStateManager.hydrateServerFlows).toHaveBeenCalledWith(
        serverFlows,
      );
    });

    it('clears the store when no budget is selected', async () => {
      mockStateManager.budgetId = '';
      await flowService.loadFlows();
      expect(mockApiClient.request).not.toHaveBeenCalled();
      expect(mockStateManager.setFlows).toHaveBeenCalledWith([]);
    });
  });

  describe('validation failure paths', () => {
    it('createFlow rejects invalid data with the flow-worded error before any API call', async () => {
      validation.ok = false;
      await expect(
        flowService.createFlow({ id: '', nm: '' } as never),
      ).rejects.toThrow('Invalid flow data');
      expect(mockApiClient.request).not.toHaveBeenCalled();
    });

    it("updateFlow's validate closure surfaces the first zod issue", async () => {
      validation.ok = false;
      validation.issues = [{ path: ['nm'], message: 'too short' }];
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.validate();
        },
      );
      await expect(
        flowService.updateFlow('item-1', { nm: '' }),
      ).rejects.toThrow('Invalid nm: too short');
    });

    it('updateFlow throws Flow not found for an unknown id', async () => {
      await expect(
        flowService.updateFlow('missing-id', { nm: 'X' }),
      ).rejects.toThrow('Flow not found');
      expect(mockEnhancedMutation.executeMutation).not.toHaveBeenCalled();
    });

    it("updateFlow's apiCall swaps in the server response (real schedule ids)", async () => {
      const serverFlow = { id: 'item-1', nm: 'Server Truth', sch: [] };
      mockApiClient.request.mockResolvedValue(serverFlow);
      mockStateManager.currentSelectedFlow = { id: 'item-1' };
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.validate();
          await options.apiCall();
        },
      );

      await flowService.updateFlow('item-1', { nm: 'Server Truth' });

      expect(mockApiClient.request).toHaveBeenCalledWith(
        'PUT',
        '/api/budgets/budget-1/flows/item-1',
        { nm: 'Server Truth' },
        { correlationId: undefined },
      );
      const finalItems = mockStateManager.setFlows.mock.lastCall![0];
      expect(finalItems[0]).toBe(serverFlow);
      expect(mockStateManager.setSelectedFlow).toHaveBeenCalledWith(serverFlow);
    });
  });

  describe('selectFlow', () => {
    it('sets the selected flow on the store (and clears it with null)', () => {
      const flow = { id: 'item-1' } as never;
      flowService.selectFlow(flow);
      expect(mockStateManager.setSelectedFlow).toHaveBeenCalledWith(flow);
      flowService.selectFlow(null);
      expect(mockStateManager.setSelectedFlow).toHaveBeenLastCalledWith(null);
    });
  });

  describe('resolveFlowEventAtomic / deleteFlowEventAtomic optimistic branches', () => {
    const flowEvent = (overrides: Record<string, unknown> = {}) =>
      ({
        schId: 'sch-1',
        pos: 3,
        dueOn: '2026-07-01',
        amt: 2500,
        item: {
          id: 'item-1',
          nm: 'Test Item',
          act: 'acc-1',
          cat: 'cat-1',
          trk: false,
        },
        ...overrides,
      }) as never;

    beforeEach(() => {
      mockStateManager.currentFlows = [
        {
          id: 'item-1',
          nm: 'Test Item',
          act: 'acc-1',
          cat: 'cat-1',
          sch: [{ id: 'sch-1', res: [], del: [] }],
        },
      ];
      mockStateManager.currentAccounts = [{ id: 'acc-1', bal: 10000 }];
      mockStateManager.currentCategories = [{ id: 'cat-1', typ: 'E' }];
      mockStateManager.currentSelectedFlow = { id: 'item-1' };
      mockStateManager.currentSelectedAccount = { id: 'acc-1', bal: 10000 };
    });

    it('resolve applies the no-transaction balance impact and re-selects the flow', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          return { success: true, historyId: 'h1' };
        },
      );

      const result = await flowService.resolveFlowEventAtomic(flowEvent());

      expect(result).toEqual({ success: true, historyId: 'h1' });
      // Position registered against stale-refetch resurrection.
      expect(
        mockStateManager.registerOptimisticPositionOp,
      ).toHaveBeenCalledWith('item-1', 'sch-1', 3, 'res');
      // Selected flow re-pointed at the updated snapshot (392).
      expect(mockStateManager.setSelectedFlow).toHaveBeenCalled();
      // Expense with no transactions: balance decreases by |amt| (403+).
      const accounts = mockStateManager.setAccounts.mock.lastCall![0];
      expect(accounts[0].bal).toBe(7500);
      expect(mockStateManager.setSelectedAccount).toHaveBeenCalled();
    });

    it("resolve reads the category type from the change's category when present (360)", async () => {
      mockStateManager.currentCategories = [
        { id: 'cat-1', typ: 'E' },
        { id: 'cat-income', typ: 'I' },
      ];
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          return { success: true, historyId: 'h1' };
        },
      );

      await flowService.resolveFlowEventAtomic(
        flowEvent({ change: { cat: 'cat-income', amt: 1000 } }),
      );

      // Income: balance increases.
      const accounts = mockStateManager.setAccounts.mock.lastCall![0];
      expect(accounts[0].bal).toBe(11000);
    });

    it('resolve rollback restores items and hands ONLY the touched account to the version-gated rollback (470)', async () => {
      const originalItems = [...mockStateManager.currentFlows];
      mockStateManager.currentAccounts = [
        { id: 'acc-1', bal: 10000, ver: 4 },
        { id: 'acc-2', bal: 300, ver: 9 },
      ];
      const originalAccounts = mockStateManager.currentAccounts;
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
          return { success: true, historyId: 'h1' };
        },
      );

      await flowService.resolveFlowEventAtomic(flowEvent());

      expect(mockStateManager.clearOptimisticPositionOp).toHaveBeenCalledWith(
        'item-1',
        'sch-1',
        3,
      );
      expect(mockStateManager.setFlows).toHaveBeenLastCalledWith(originalItems);
      // No whole-array restore any more: the store decides, per account,
      // whether the optimistic value is still there to undo.
      expect(mockStateManager.setAccounts).toHaveBeenCalledTimes(1);
      expect(mockStateManager.rollbackOptimisticAccounts).toHaveBeenCalledWith(
        [{ id: 'acc-1', bal: 7500, ver: 4 }],
        originalAccounts,
      );
    });

    it('resolve rollback with no balance impact rolls back no account', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
          return { success: true, historyId: 'h1' };
        },
      );

      await flowService.resolveFlowEventAtomic(flowEvent(), 'D');

      expect(mockStateManager.rollbackOptimisticAccounts).toHaveBeenCalledWith(
        [],
        mockStateManager.currentAccounts,
      );
    });

    it('resolve applies the response accounts only when their version is newer', async () => {
      // The store's real upsert, run against this file's state-manager double.
      const { EntityStateStore: RealStore } = await vi.importActual<
        typeof import('../EntityStateStore')
      >('../EntityStateStore');
      mockStateManager.upsertAccountsIfNewer.mockImplementationOnce(
        (incoming: any) =>
          RealStore.prototype.upsertAccountsIfNewer.call(
            mockStateManager as any,
            incoming,
          ),
      );
      mockStateManager.currentAccounts = [
        { id: 'acc-1', bal: 10000, ver: 4 },
        { id: 'acc-2', bal: 300, ver: 9 },
      ];
      mockEnhancedMutation.executeMutation.mockResolvedValue({
        success: true,
        historyId: 'h1',
        accounts: [
          { id: 'acc-1', bal: 7500, ver: 5 }, // newer: applied
          { id: 'acc-2', bal: 1, ver: 8 }, // older: ignored
        ],
      });

      const result = await flowService.resolveFlowEventAtomic(flowEvent());

      expect(result).toMatchObject({ success: true, historyId: 'h1' });
      expect(mockStateManager.setAccounts).toHaveBeenLastCalledWith([
        { id: 'acc-1', bal: 7500, ver: 5 },
        { id: 'acc-2', bal: 300, ver: 9 },
      ]);
    });

    it('resolve with no accounts in the response upserts nothing', async () => {
      mockEnhancedMutation.executeMutation.mockResolvedValue({
        success: true,
        historyId: 'h1',
        accounts: [],
      });

      await flowService.resolveFlowEventAtomic(flowEvent());

      expect(mockStateManager.upsertAccountsIfNewer).not.toHaveBeenCalled();
    });

    it('delete re-selects the updated flow snapshot when it was selected (522)', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          return { success: true, historyId: 'h2' };
        },
      );

      const result = await flowService.deleteFlowEventAtomic(flowEvent());

      expect(result).toEqual({ success: true, historyId: 'h2' });
      expect(
        mockStateManager.registerOptimisticPositionOp,
      ).toHaveBeenCalledWith('item-1', 'sch-1', 3, 'del');
      expect(mockStateManager.setSelectedFlow).toHaveBeenCalled();
    });

    it('delete rollback restores the flows snapshot and the selected flow (552)', async () => {
      const originalFlows = mockStateManager.currentFlows;
      const selected = mockStateManager.currentSelectedFlow;
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
          return { success: true, historyId: 'h3' };
        },
      );

      await flowService.deleteFlowEventAtomic(flowEvent());

      expect(mockStateManager.clearOptimisticPositionOp).toHaveBeenCalledWith(
        'item-1',
        'sch-1',
        3,
      );
      expect(mockStateManager.setFlows.mock.lastCall![0]).toBe(originalFlows);
      expect(mockStateManager.setSelectedFlow.mock.lastCall![0]).toBe(selected);
    });
  });
});

describe('AccountApiService - Optimistic Updates', () => {
  let accountService: AccountApiService;

  beforeEach(() => {
    (AccountApiService as any).instance = undefined;
    accountService = AccountApiService.getInstance();
    vi.clearAllMocks();

    mockStateManager.budgetId = 'budget-1';
    mockStateManager.currentAccounts = [
      {
        id: 'acc-1',
        nm: 'Checking',
        bgt: 'budget-1',
        bal: 1000,
        sort: 1,
        typ: 'checking',
        upd: '2024-01-01',
      },
    ];
    mockStateManager.currentSelectedAccount = null;
  });

  describe('createAccount with optimistic updates', () => {
    it('adds temp account to state immediately', async () => {
      const newAccount = {
        id: '',
        nm: 'Savings',
        bgt: 'budget-1',
        bal: 0,
        sort: 2,
        typ: 'savings' as const,
        upd: '',
      };
      mockApiClient.request.mockResolvedValue({
        ...newAccount,
        id: 'real-acc-1',
      });

      await accountService.createAccount(newAccount as any, {
        optimistic: true,
        correlationId: 'corr-acc-1',
      });

      expect(mockStateManager.setAccounts).toHaveBeenCalled();
      const firstCall = mockStateManager.setAccounts.mock.calls[0][0];
      const tempAccount = firstCall.find((a: any) => a.id.startsWith('temp-'));
      expect(tempAccount).toBeDefined();
      expect(tempAccount.nm).toBe('Savings');
    });

    it('registers rollback that removes temp account', async () => {
      const newAccount = {
        id: '',
        nm: 'Savings',
        bgt: 'budget-1',
        bal: 0,
        sort: 2,
        typ: 'savings' as const,
        upd: '',
      };
      mockApiClient.request.mockResolvedValue({
        ...newAccount,
        id: 'real-acc-1',
      });

      await accountService.createAccount(newAccount as any, {
        optimistic: true,
        correlationId: 'corr-acc-2',
      });

      const rollbackFn =
        mockStateManager.trackOptimistic.mock.calls[0][1].rollback;
      mockStateManager.currentAccounts = [
        ...mockStateManager.currentAccounts,
        { id: 'temp-corr-acc-2', nm: 'Savings' },
      ];
      rollbackFn();

      const lastCallAccounts = mockStateManager.setAccounts.mock.lastCall![0];
      expect(
        lastCallAccounts.find((a: any) => a.id === 'temp-corr-acc-2'),
      ).toBeUndefined();
    });

    it('confirms the pending optimistic entry from the HTTP response when SSE has not arrived (HTTP-first)', async () => {
      const newAccount = {
        id: '',
        nm: 'Savings',
        bgt: 'budget-1',
        bal: 0,
        sort: 2,
        typ: 'savings' as const,
        upd: '',
      };
      const created = { ...newAccount, id: 'real-acc-1' };
      mockApiClient.request.mockResolvedValue(created);
      mockStateManager.hasPendingOptimistic.mockReturnValue(true);

      await accountService.createAccount(newAccount as any, {
        optimistic: true,
        correlationId: 'corr-acc-http',
      });

      expect(mockStateManager.confirmOptimistic).toHaveBeenCalledWith(
        'corr-acc-http',
        created,
      );
    });

    it('does not re-confirm when the SSE event already confirmed (SSE-first)', async () => {
      const newAccount = {
        id: '',
        nm: 'Savings',
        bgt: 'budget-1',
        bal: 0,
        sort: 2,
        typ: 'savings' as const,
        upd: '',
      };
      mockApiClient.request.mockResolvedValue({
        ...newAccount,
        id: 'real-acc-1',
      });
      mockStateManager.hasPendingOptimistic.mockReturnValue(false);

      await accountService.createAccount(newAccount as any, {
        optimistic: true,
        correlationId: 'corr-acc-http',
      });

      expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
    });
  });

  describe('updateAccount via executeMutation', () => {
    it('calls executeMutation with correct entity key', async () => {
      mockEnhancedMutation.executeMutation.mockResolvedValue(undefined);

      await accountService.updateAccount('acc-1', { nm: 'Updated' });

      expect(mockEnhancedMutation.executeMutation).toHaveBeenCalledWith(
        'account',
        'budget:budget-1:account:acc-1',
        expect.objectContaining({
          operation: 'update-account:acc-1',
        }),
      );
    });

    it('optimisticUpdate callback updates account in state', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          return options.optimisticUpdate();
        },
      );

      await accountService.updateAccount('acc-1', { nm: 'Renamed' });

      expect(mockStateManager.setAccounts).toHaveBeenCalled();
      const updated = mockStateManager.setAccounts.mock.calls[0][0];
      expect(updated[0].nm).toBe('Renamed');
    });

    it('updates selected account when it matches', async () => {
      mockStateManager.currentSelectedAccount = { id: 'acc-1', nm: 'Checking' };

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          return options.optimisticUpdate();
        },
      );

      await accountService.updateAccount('acc-1', { nm: 'Renamed' });

      expect(mockStateManager.setSelectedAccount).toHaveBeenCalledWith(
        expect.objectContaining({ nm: 'Renamed' }),
      );
    });
  });

  describe('deleteAccount with optimistic updates', () => {
    it('removes account from state immediately', async () => {
      mockApiClient.request.mockResolvedValue(undefined);

      await accountService.deleteAccount('acc-1', undefined, {
        optimistic: true,
        correlationId: 'corr-del-1',
      });

      expect(mockStateManager.setAccounts).toHaveBeenCalledWith([]);
    });

    it('clears selected account if it was the deleted one', async () => {
      mockStateManager.currentSelectedAccount = { id: 'acc-1', nm: 'Checking' };
      mockApiClient.request.mockResolvedValue(undefined);

      await accountService.deleteAccount('acc-1', undefined, {
        optimistic: true,
        correlationId: 'corr-del-2',
      });

      expect(mockStateManager.setSelectedAccount).toHaveBeenCalledWith(null);
    });

    it('rollback restores deleted account in sorted order', async () => {
      mockApiClient.request.mockResolvedValue(undefined);

      await accountService.deleteAccount('acc-1', undefined, {
        optimistic: true,
        correlationId: 'corr-del-3',
      });

      const rollbackFn =
        mockStateManager.trackOptimistic.mock.calls[0][1].rollback;
      mockStateManager.currentAccounts = [];
      rollbackFn();

      expect(mockStateManager.setAccounts).toHaveBeenLastCalledWith(
        expect.arrayContaining([expect.objectContaining({ id: 'acc-1' })]),
      );
    });
  });
});

describe('CategoryApiService - Optimistic Create HTTP Fallback', () => {
  let categoryService: CategoryApiService;

  beforeEach(() => {
    (CategoryApiService as any).instance = undefined;
    categoryService = CategoryApiService.getInstance();
    vi.clearAllMocks();

    mockStateManager.budgetId = 'budget-1';
    mockStateManager.currentCategories = [];
  });

  const newCategory = {
    id: '',
    nm: 'Groceries',
    bgt: 'budget-1',
    typ: 'E',
    sort: 1,
    upd: '',
  };

  it('confirms the pending optimistic entry from the HTTP response when SSE has not arrived (HTTP-first)', async () => {
    const created = { ...newCategory, id: 'real-cat-1' };
    mockEnhancedMutation.executeMutation.mockResolvedValue(created);
    mockStateManager.hasPendingOptimistic.mockReturnValue(true);

    await categoryService.createCategory(newCategory as any, {
      optimistic: true,
      correlationId: 'corr-cat-1',
    });

    expect(mockStateManager.trackOptimistic).toHaveBeenCalledWith(
      'corr-cat-1',
      expect.objectContaining({
        entityType: 'category',
        operation: 'create',
        tempId: 'temp-corr-cat-1',
      }),
    );
    expect(mockStateManager.confirmOptimistic).toHaveBeenCalledWith(
      'corr-cat-1',
      created,
    );
  });

  it('does not re-confirm when the SSE event already confirmed (SSE-first)', async () => {
    mockEnhancedMutation.executeMutation.mockResolvedValue({
      ...newCategory,
      id: 'real-cat-1',
    });
    mockStateManager.hasPendingOptimistic.mockReturnValue(false);

    await categoryService.createCategory(newCategory as any, {
      optimistic: true,
      correlationId: 'corr-cat-1',
    });

    expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
  });

  it('rolls back the pending optimistic entry when the mutation fails', async () => {
    mockEnhancedMutation.executeMutation.mockRejectedValue(
      new Error('network down'),
    );

    await expect(
      categoryService.createCategory(newCategory as any, {
        optimistic: true,
        correlationId: 'corr-cat-err',
      }),
    ).rejects.toThrow('network down');

    expect(mockStateManager.rollbackOptimistic).toHaveBeenCalledWith(
      'corr-cat-err',
    );
    expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
  });
});

describe('CategoryApiService - delete re-points flows', () => {
  let categoryService: CategoryApiService;

  beforeEach(() => {
    (CategoryApiService as any).instance = undefined;
    categoryService = CategoryApiService.getInstance();
    vi.clearAllMocks();

    mockStateManager.budgetId = 'budget-1';
    mockStateManager.currentCategories = [
      { id: 'cat-1', nm: 'Food', typ: 'E', sort: 1 },
      { id: 'cat-2', nm: 'Other', typ: 'E', sort: 2 },
    ] as never[];
    mockStateManager.currentSelectedCategory = { id: 'cat-1' };
    mockStateManager.currentFlows = [
      { id: 'item-1', nm: 'Groceries', cat: 'cat-1' },
      { id: 'item-2', nm: 'Rent', cat: 'cat-2' },
    ] as never[];
    mockApiClient.request.mockResolvedValue(undefined);
  });

  it('optimistic delete re-points affected flows to the replacement, removes the category, and clears the selection', async () => {
    await categoryService.deleteCategory('cat-1', 'cat-2', {
      optimistic: true,
      correlationId: 'corr-cat-del',
    });

    // Flows re-pointed FIRST (prevents calculator crashes on a dangling cat).
    const repointed = mockStateManager.setFlows.mock.calls[0][0];
    expect(repointed.find((i: any) => i.id === 'item-1').cat).toBe('cat-2');
    expect(repointed.find((i: any) => i.id === 'item-2').cat).toBe('cat-2');
    // Category removed and the deleted selection cleared.
    const categories = mockStateManager.setCategories.mock.calls[0][0];
    expect(categories.find((c: any) => c.id === 'cat-1')).toBeUndefined();
    expect(mockStateManager.setSelectedCategory).toHaveBeenCalledWith(null);
    // The DELETE carries the replacement in the query string.
    expect(mockApiClient.request).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/budget-1/categories/cat-1?replacementCategoryId=cat-2',
      undefined,
      { correlationId: 'corr-cat-del' },
    );
  });

  it('optimistic rollback restores categories, flows, and the selected category', async () => {
    await categoryService.deleteCategory('cat-1', 'cat-2', {
      optimistic: true,
      correlationId: 'corr-cat-del',
    });

    const rollback = mockStateManager.trackOptimistic.mock.calls[0][1].rollback;
    rollback();

    expect(mockStateManager.setCategories.mock.lastCall![0]).toBe(
      mockStateManager.currentCategories,
    );
    expect(mockStateManager.setFlows.mock.lastCall![0]).toBe(
      mockStateManager.currentFlows,
    );
    expect(mockStateManager.setSelectedCategory.mock.lastCall![0]).toBe(
      mockStateManager.currentSelectedCategory,
    );
  });

  it('non-optimistic delete re-points flows only after the API succeeds', async () => {
    await categoryService.deleteCategory('cat-1', 'cat-2');

    expect(mockApiClient.request).toHaveBeenCalled();
    const repointed = mockStateManager.setFlows.mock.lastCall![0];
    expect(repointed.find((i: any) => i.id === 'item-1').cat).toBe('cat-2');
  });
});

describe('BudgetApiService.selectBudget', () => {
  let budgetService: BudgetApiService;

  beforeEach(() => {
    (BudgetApiService as any).instance = undefined;
    budgetService = BudgetApiService.getInstance();
    vi.clearAllMocks();
    mockStateManager.budgetId = 'budget-1';
  });

  it('clears every child collection (including flows) when switching budgets', () => {
    budgetService.selectBudget({ id: 'budget-2', nm: 'Other' } as never);

    expect(mockStateManager.setFlows).toHaveBeenCalledWith(null);
    expect(mockStateManager.setSelectedFlow).toHaveBeenCalledWith(null);
    expect(mockStateManager.setAccounts).toHaveBeenCalledWith(null);
    expect(mockStateManager.setCategories).toHaveBeenCalledWith(null);
    expect(mockStateManager.budgetId).toBe('budget-2');
  });

  it('does nothing when re-selecting the current budget', () => {
    budgetService.selectBudget({ id: 'budget-1', nm: 'Same' } as never);
    expect(mockStateManager.setFlows).not.toHaveBeenCalled();
  });
});
