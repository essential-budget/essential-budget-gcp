/**
 * Unified API Service - Single service handling all entity types
 *
 * This service acts as a facade, delegating to specialized entity services:
 * - BudgetApiService, AccountApiService, CategoryApiService
 * - FlowApiService, ChangeApiService, HistoryApiService
 *
 * Benefits of this architecture:
 * - Backward compatibility: Existing code continues to work
 * - Separation of concerns: Each entity has its own service
 * - Testability: Entity services can be tested independently
 * - Maintainability: Changes to one entity don't affect others
 */

import { EntityStateStore, type EntityLoader } from './EntityStateStore';
import { ApiClient } from './ApiClient';
import {
  BudgetApiService,
  AccountApiService,
  CategoryApiService,
  FlowApiService,
  ChangeApiService,
  HistoryApiService,
  ThemeApiService,
  IconSetApiService,
} from './entities';
import type {
  Budget,
  Account,
  Category,
  Flow,
  FlowEvent,
  FlowEventChange,
  HistoryItem,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import type { CreateHistoryEntry } from '@my-eb-app/shared/schemas';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

// Re-export SanitizedApiError for consumers that import from ApiService
export { SanitizedApiError } from './ApiClient';

/**
 * Unified API Service that handles all entity types
 */
export class ApiService {
  private static instance: ApiService;

  // HTTP client for authenticated API requests
  private apiClient = ApiClient.getInstance();

  // Centralized state manager for all entity data and SSE handling
  private stateManager = EntityStateStore.getInstance();

  // Entity-specific services
  private budgetService = BudgetApiService.getInstance();
  private accountService = AccountApiService.getInstance();
  private categoryService = CategoryApiService.getInstance();
  private flowService = FlowApiService.getInstance();
  private changeService = ChangeApiService.getInstance();
  private historyService = HistoryApiService.getInstance();

  // Public observables (delegated to stateManager)
  public readonly budgetCreationUsage$ = this.stateManager.budgetCreationUsage$;
  public readonly budgets$ = this.stateManager.budgets$;
  public readonly selectedBudget$ = this.stateManager.selectedBudget$;
  public readonly accounts$ = this.stateManager.accounts$;
  public readonly selectedAccount$ = this.stateManager.selectedAccount$;
  public readonly categories$ = this.stateManager.categories$;
  public readonly selectedCategory$ = this.stateManager.selectedCategory$;
  public readonly flows$ = this.stateManager.flows$;
  public readonly selectedFlow$ = this.stateManager.selectedFlow$;
  public readonly changes$ = this.stateManager.changes$;
  public readonly selectedHistoryItem$ = this.stateManager.selectedHistoryItem$;
  public readonly historyRefreshTrigger$ =
    this.stateManager.historyRefreshTrigger$;
  public readonly historyItemsRemoved$ = this.stateManager.historyItemsRemoved$;
  public readonly historyItemsAdded$ = this.stateManager.historyItemsAdded$;
  public readonly iconGenerationProgress$ =
    this.stateManager.iconGenerationProgress$;
  public readonly budgetAccessRevoked$ = this.stateManager.budgetAccessRevoked$;
  public readonly budgetRefreshRequired$ =
    this.stateManager.budgetRefreshRequired$;
  /** Emits on ANY SSE reconnection - used by ResolvedHistoryCache to clear cache */
  public readonly sseReconnected$ = this.stateManager.sseReconnected$;
  /** Emits item ID when an item is deleted - used to clear history cache for that item */
  public readonly flowDeleted$ = this.stateManager.itemDeleted$;

  // Synchronous getter for current changes (no Promise overhead)
  public get currentChanges(): FlowEventChange[] {
    return this.stateManager.currentChanges;
  }

  private constructor() {
    // Register this service as the entity loader for SSE reconnection callbacks
    this.stateManager.setEntityLoader(this as EntityLoader);
  }

  static getInstance(): ApiService {
    if (!ApiService.instance) {
      ApiService.instance = new ApiService();
    }
    return ApiService.instance;
  }

  /**
   * Make an authenticated API request (delegates to ApiClient)
   */
  public async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts?: ApiCallOptions,
  ): Promise<T> {
    return this.apiClient.request<T>(method, path, body, {
      correlationId: opts?.correlationId,
    });
  }

  // ============= DATA MANAGEMENT =============

  clearAllData(): void {
    this.stateManager.clearAllData();
    // Clear caches in other singleton services
    ThemeApiService.getInstance().clearCache();
    IconSetApiService.getInstance().clearCache();
  }

  // ============= BUDGET OPERATIONS =============

  async loadBudgets(): Promise<void> {
    return this.budgetService.loadBudgets();
  }

  async loadBudgetsOrThrow(): Promise<Budget[]> {
    return this.budgetService.loadBudgetsOrThrow();
  }

  async createBudget(budget: Budget, opts?: ApiCallOptions): Promise<Budget> {
    return this.budgetService.createBudget(budget, opts);
  }

  async updateBudget(
    id: string,
    updates: Partial<Budget>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.budgetService.updateBudget(id, updates, opts);
  }

  updateBudgetSort(id: string, newSort: number): void {
    return this.budgetService.updateBudgetSort(id, newSort);
  }

  async deleteBudget(id: string, opts?: ApiCallOptions): Promise<void> {
    return this.budgetService.deleteBudget(id, opts);
  }

  selectBudget(budget: Budget | null): void {
    return this.budgetService.selectBudget(budget);
  }

  hydrateBudgetBootstrap(data: {
    budget: Budget;
    accounts?: Account[];
    categories?: Category[];
    items?: Flow[];
    changes?: FlowEventChange[];
  }): void {
    const currentBudgets = this.stateManager.currentBudgets;
    if (
      currentBudgets &&
      !currentBudgets.some((budget) => budget.id === data.budget.id)
    ) {
      this.stateManager.setBudgets(
        [...currentBudgets, data.budget].sort(
          (a, b) => (a.sort ?? 0) - (b.sort ?? 0),
        ),
      );
    }

    this.budgetService.selectBudget(data.budget);

    if (data.accounts !== undefined) {
      this.stateManager.setAccounts(
        [...data.accounts].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
      );
    }
    if (data.categories !== undefined) {
      this.stateManager.setCategories(
        [...data.categories].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
      );
    }
    if (data.items !== undefined) {
      // Refetch sink: reconcile against pending optimistic deletes/resolves so a
      // pre-commit bootstrap snapshot cannot resurrect a just-removed event.
      this.stateManager.hydrateServerFlows(data.items);
    }
    if (data.changes !== undefined) {
      this.stateManager.setChanges(data.changes);
    }
  }

  /**
   * Clear the refetch-guard protection for an optimistically resolved/deleted
   * position. Called by undo so a subsequent refetch does not re-apply the
   * resolve/delete that is being reversed.
   */
  clearOptimisticPositionOp(itemId: string, schId: string, pos: number): void {
    this.stateManager.clearOptimisticPositionOp(itemId, schId, pos);
  }

  // ============= ACCOUNT OPERATIONS =============

  async loadAccounts(): Promise<void> {
    return this.accountService.loadAccounts();
  }

  async createAccount(
    account: Account,
    opts?: ApiCallOptions,
  ): Promise<Account> {
    return this.accountService.createAccount(account, opts);
  }

  async updateAccount(
    id: string,
    updates: Partial<Account>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.accountService.updateAccount(id, updates, opts);
  }

  async deleteAccount(
    id: string,
    replacementAccountId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.accountService.deleteAccount(id, replacementAccountId, opts);
  }

  selectAccount(account: Account | null): void {
    return this.accountService.selectAccount(account);
  }

  // ============= CATEGORY OPERATIONS =============

  async loadCategories(): Promise<void> {
    return this.categoryService.loadCategories();
  }

  async createCategory(
    category: Category,
    opts?: ApiCallOptions,
  ): Promise<Category> {
    return this.categoryService.createCategory(category, opts);
  }

  async updateCategory(
    id: string,
    updates: Partial<Category>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.categoryService.updateCategory(id, updates, opts);
  }

  async deleteCategory(
    id: string,
    replacementCategoryId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.categoryService.deleteCategory(id, replacementCategoryId, opts);
  }

  selectCategory(category: Category | null): void {
    return this.categoryService.selectCategory(category);
  }

  // ============= FLOW (BUDGET PARENT) OPERATIONS =============

  async loadFlows(): Promise<void> {
    return this.flowService.loadFlows();
  }

  async createFlow(item: Flow, opts?: ApiCallOptions): Promise<Flow> {
    return this.flowService.createFlow(item, opts);
  }

  async updateFlow(
    id: string,
    updates: Partial<Flow>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.flowService.updateFlow(id, updates, opts);
  }

  async deleteFlow(id: string, opts?: ApiCallOptions): Promise<void> {
    return this.flowService.deleteFlow(id, opts);
  }

  async resolveFlowEventAtomic(
    flowEvent: FlowEvent,
    status: 'R' | 'D' = 'R',
    actualAmount?: number,
    opts?: ApiCallOptions,
  ): Promise<{ success: boolean; historyId: string }> {
    return this.flowService.resolveFlowEventAtomic(
      flowEvent,
      status,
      actualAmount,
      opts,
    );
  }

  async deleteFlowEventAtomic(
    flowEvent: FlowEvent,
    opts?: ApiCallOptions,
  ): Promise<{ success: boolean; historyId: string }> {
    return this.flowService.deleteFlowEventAtomic(flowEvent, opts);
  }

  selectFlow(item: Flow | null): void {
    return this.flowService.selectFlow(item);
  }

  // ============= FLOW EVENT CHANGE OPERATIONS =============

  async loadChanges(): Promise<void> {
    return this.changeService.loadChanges();
  }

  async getChangesByFlowId(flowId: string): Promise<FlowEventChange[]> {
    return this.changeService.getChangesByFlowId(flowId);
  }

  async getChangeByPosition(
    flowId: string,
    position: number,
  ): Promise<FlowEventChange | null> {
    return this.changeService.getChangeByPosition(flowId, position);
  }

  async upsertChange(
    change: FlowEventChange,
    opts?: ApiCallOptions,
  ): Promise<FlowEventChange> {
    return this.changeService.upsertChange(change, opts);
  }

  async deleteChange(changeId: string, opts?: ApiCallOptions): Promise<void> {
    return this.changeService.deleteChange(changeId, opts);
  }

  async deleteChangeByPosition(
    flowId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.changeService.deleteChangeByPosition(flowId, position, opts);
  }

  async bulkUpsertChanges(
    changes: FlowEventChange[],
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.changeService.bulkUpsertChanges(changes, opts);
  }

  // ============= HISTORY OPERATIONS =============

  async getHistoryByFlowId(flowId: string): Promise<HistoryItem[]> {
    return this.historyService.getHistoryByFlowId(flowId);
  }

  async getHistory(options?: {
    status?: FlowEventStatus[];
    searchText?: string;
    limit?: number;
    offset?: number;
  }): Promise<HistoryItem[]> {
    return this.historyService.getHistory(options);
  }

  async getResolvedHistoryForDateRange(
    startDate: Date,
    endDate: Date,
  ): Promise<HistoryItem[]> {
    return this.historyService.getResolvedHistoryForDateRange(
      startDate,
      endDate,
    );
  }

  async getResolvedHistoryForYear(year: number): Promise<HistoryItem[]> {
    return this.historyService.getResolvedHistoryForYear(year);
  }

  async getHistoryById(historyId: string): Promise<HistoryItem | null> {
    return this.historyService.getHistoryById(historyId);
  }

  async getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }> {
    return this.historyService.getHistoryDateRange();
  }

  async createHistoryEntry(
    entry: CreateHistoryEntry,
    opts?: ApiCallOptions,
  ): Promise<string> {
    return this.historyService.createHistoryEntry(entry, opts);
  }

  async deleteHistoryEntry(
    historyId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    return this.historyService.deleteHistoryEntry(historyId, opts);
  }

  /**
   * Undo a history entry and reload affected entities.
   * This is an orchestration method that coordinates multiple entity services.
   */
  async undoHistoryEntry(
    historyId: string,
    reverseBalance: boolean = true,
  ): Promise<{
    success: boolean;
    flowId: string;
    position: number;
    changeRestored: boolean;
  }> {
    const result = await this.historyService.undoHistoryEntryApi(
      historyId,
      reverseBalance,
    );

    // Reload items and changes to reflect the undo
    await Promise.all([
      this.flowService.loadFlows(),
      this.changeService.loadChanges(),
    ]);

    return result;
  }

  selectHistoryItem(historyItem: HistoryItem | null): void {
    return this.historyService.selectHistoryItem(historyItem);
  }

  // ============= CLEANUP =============

  dispose(): void {
    this.stateManager.dispose();
  }
}
