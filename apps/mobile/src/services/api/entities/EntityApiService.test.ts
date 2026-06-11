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
const { mockApiClient, mockStateManager, mockEnhancedMutation } = vi.hoisted(
  () => ({
    mockApiClient: {
      request: vi.fn(),
      getInstance: vi.fn(),
    },
    mockStateManager: {
      budgetId: 'budget-1',
      currentItems: [] as any[],
      currentAccounts: [] as any[],
      currentCategories: [] as any[],
      currentSelectedItem: null as any,
      currentSelectedAccount: null as any,
      currentSelectedCategory: null as any,
      setItems: vi.fn(),
      setAccounts: vi.fn(),
      setCategories: vi.fn(),
      setSelectedItem: vi.fn(),
      setSelectedAccount: vi.fn(),
      setSelectedCategory: vi.fn(),
      trackOptimistic: vi.fn(),
      hasPendingOptimistic: vi.fn().mockReturnValue(false),
      confirmOptimistic: vi.fn(),
      rollbackOptimistic: vi.fn(),
      getInstance: vi.fn(),
    },
    mockEnhancedMutation: {
      executeMutation: vi.fn(),
    },
  }),
);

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

// Mock Zod schemas to always pass validation
vi.mock('@my-eb-app/shared/schemas', () => ({
  ItemSchema: {
    omit: () => ({
      extend: () => ({
        partial: () => ({
          safeParse: () => ({ success: true }),
        }),
      }),
    }),
  },
  UpdateItemSchema: { safeParse: () => ({ success: true }) },
  AccountSchema: { safeParse: () => ({ success: true }) },
  UpdateAccountSchema: { safeParse: () => ({ success: true }) },
  CategorySchema: { safeParse: () => ({ success: true }) },
  UpdateCategorySchema: { safeParse: () => ({ success: true }) },
  ScheduleBaseSchema: {},
}));

vi.mock('@my-eb-app/shared', () => ({
  DateUtils: {
    toDateAtNoon: vi.fn((d: any) => d),
  },
}));

import { ItemApiService } from './ItemApiService';
import { AccountApiService } from './AccountApiService';
import { CategoryApiService } from './CategoryApiService';

describe('ItemApiService - Optimistic Updates', () => {
  let itemService: ItemApiService;

  beforeEach(() => {
    (ItemApiService as any).instance = undefined;
    itemService = ItemApiService.getInstance();
    vi.clearAllMocks();

    mockStateManager.budgetId = 'budget-1';
    mockStateManager.currentItems = [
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
    mockStateManager.currentSelectedItem = null;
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

      await itemService.createItem(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      // Should have added temp item to state
      expect(mockStateManager.setItems).toHaveBeenCalled();
      const firstCall = mockStateManager.setItems.mock.calls[0][0];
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

      await itemService.createItem(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockStateManager.trackOptimistic).toHaveBeenCalledWith(
        'corr-123',
        expect.objectContaining({
          entityType: 'item',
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

      await itemService.createItem(newItem as any, {
        optimistic: true,
        correlationId: 'corr-123',
      });

      expect(mockApiClient.request).toHaveBeenCalledWith(
        'POST',
        '/api/budgets/budget-1/items',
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

      await itemService.createItem(newItem as any, {
        optimistic: true,
        correlationId: 'corr-456',
      });

      // Execute the rollback function that was registered
      const rollbackFn =
        mockStateManager.trackOptimistic.mock.calls[0][1].rollback;
      mockStateManager.currentItems = [
        ...mockStateManager.currentItems,
        { id: 'temp-corr-456', nm: 'New Item' },
      ];
      rollbackFn();

      // Rollback should remove the temp item
      const lastCallItems = mockStateManager.setItems.mock.lastCall![0];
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

      await itemService.createItem(newItem as any, {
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

      await itemService.createItem(newItem as any, {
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

      await itemService.createItem(newItem as any);

      expect(mockStateManager.confirmOptimistic).not.toHaveBeenCalled();
    });
  });

  describe('updateItem via executeMutation', () => {
    it('calls executeMutation with correct entity key', async () => {
      mockEnhancedMutation.executeMutation.mockResolvedValue(undefined);

      await itemService.updateItem('item-1', { nm: 'Updated' });

      expect(mockEnhancedMutation.executeMutation).toHaveBeenCalledWith(
        'item',
        'budget:budget-1:item:item-1',
        expect.objectContaining({
          operation: 'update-item:item-1',
        }),
      );
    });

    it('optimisticUpdate callback updates state', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await itemService.updateItem('item-1', { nm: 'Updated Name' });

      expect(mockStateManager.setItems).toHaveBeenCalled();
      const updatedItems = mockStateManager.setItems.mock.calls[0][0];
      expect(updatedItems[0].nm).toBe('Updated Name');
    });

    it('rollback callback restores previous state', async () => {
      const originalItems = [...mockStateManager.currentItems];

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await itemService.updateItem('item-1', { nm: 'Updated Name' });

      // Rollback should restore original state
      const lastCall = mockStateManager.setItems.mock.lastCall![0];
      expect(lastCall).toEqual(originalItems);
    });
  });

  describe('deleteItem via executeMutation', () => {
    it('optimisticUpdate removes item from state', async () => {
      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await itemService.deleteItem('item-1');

      expect(mockStateManager.setItems).toHaveBeenCalledWith([]);
    });

    it('clears selected item if it was the deleted one', async () => {
      mockStateManager.currentSelectedItem = { id: 'item-1', nm: 'Test' };

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
        },
      );

      await itemService.deleteItem('item-1');

      expect(mockStateManager.setSelectedItem).toHaveBeenCalledWith(null);
    });

    it('rollback restores deleted item', async () => {
      const originalItems = [...mockStateManager.currentItems];

      mockEnhancedMutation.executeMutation.mockImplementation(
        async (_type: string, _key: string, options: any) => {
          options.optimisticUpdate();
          options.rollback();
        },
      );

      await itemService.deleteItem('item-1');

      const lastCall = mockStateManager.setItems.mock.lastCall![0];
      expect(lastCall).toEqual(originalItems);
    });

    it('throws synchronously without contacting the API when id is empty', async () => {
      await expect(itemService.deleteItem('')).rejects.toThrow(
        'deleteItem requires an item id',
      );
      expect(mockEnhancedMutation.executeMutation).not.toHaveBeenCalled();
      expect(mockApiClient.request).not.toHaveBeenCalled();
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
