/**
 * ApiStateManager - Centralized state management for API data
 *
 * Owns all BehaviorSubjects and SSE event handlers.
 * Provides reactive state management for entity data across the application.
 *
 * Responsibilities:
 * - All entity BehaviorSubjects (budgets, accounts, categories, items, changes)
 * - SSE event handling and state synchronization
 * - Safety guards (budgetId, isRefreshing, lastEventTimestamp)
 */

import { BehaviorSubject, Subject } from 'rxjs';
import {
  dataSyncSSE,
  type BudgetChangeEvent,
  type AccountChangeEvent,
  type CategoryChangeEvent,
  type ItemChangeEvent,
  type ItemEventChangeEvent,
  type IconGenerationProgressEvent,
} from '../DataSyncSSEService';
import type {
  Budget,
  Account,
  Category,
  Item,
  ItemEventChange,
  HistoryItem,
  Schedule,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Normalizes schedule dates from API (ISO strings) to Date objects at noon.
 * This ensures consistent date handling across the application.
 */
function normalizeScheduleDates(schedule: Schedule): Schedule {
  const normalized = { ...schedule };

  if (schedule.on) {
    normalized.on = DateUtils.toDateAtNoon(schedule.on);
  }
  if (schedule.beg) {
    normalized.beg = DateUtils.toDateAtNoon(schedule.beg);
  }
  if (schedule.end) {
    normalized.end = DateUtils.toDateAtNoon(schedule.end);
  }

  return normalized;
}

/**
 * Normalizes all schedule dates in an item.
 */
function normalizeItemDates(item: Item): Item {
  if (!item.sch || item.sch.length === 0) {
    return item;
  }

  return {
    ...item,
    sch: item.sch.map(normalizeScheduleDates),
  };
}

/**
 * Normalizes dates in an ItemEventChange from API (ISO strings) to Date objects.
 * This includes payOn, pdOn, and transaction dates.
 */
function normalizeChangeDates(change: ItemEventChange): ItemEventChange {
  const normalized = { ...change };

  if (change.payOn) {
    normalized.payOn = DateUtils.toDateAtNoon(change.payOn);
  }
  if (change.pdOn) {
    normalized.pdOn = DateUtils.toDateAtNoon(change.pdOn);
  }
  if (change.txs && change.txs.length > 0) {
    normalized.txs = change.txs.map((tx) => ({
      ...tx,
      date: DateUtils.toDateAtNoon(tx.date),
    }));
  }

  return normalized;
}

/**
 * Normalizes dates in a HistoryItem from API (ISO strings) to Date objects.
 * Uses abbreviated field names from the Zod schema: due, pd, dt
 */
function normalizeHistoryDates(history: HistoryItem): HistoryItem {
  const normalized = { ...history };

  // dt = event date
  if (history.dt) {
    normalized.dt = DateUtils.toDateAtNoon(history.dt);
  }
  // due = due date
  if (history.due) {
    normalized.due = DateUtils.toDateAtNoon(history.due);
  }
  // pd = paid date
  if (history.pd) {
    normalized.pd = DateUtils.toDateAtNoon(history.pd);
  }

  return normalized;
}

/**
 * Interface for entity loading operations.
 * ApiService implements this to allow SSE handlers to trigger data refresh.
 */
export interface EntityLoader {
  loadBudgets(): Promise<void>;
  loadAccounts(): Promise<void>;
  loadCategories(): Promise<void>;
  loadItems(): Promise<void>;
  loadChanges(): Promise<void>;
}

/**
 * Centralized state manager for all API entity data.
 * Singleton pattern ensures consistent state across the application.
 */
export class ApiStateManager {
  private static instance: ApiStateManager;

  // Entity loader for SSE reconnection/refresh callbacks
  private entityLoader: EntityLoader | null = null;

  // ============= BEHAVIOR SUBJECTS =============

  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private selectedAccountSubject = new BehaviorSubject<Account | null>(null);
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private itemsSubject = new BehaviorSubject<Item[] | null>(null);
  private selectedItemSubject = new BehaviorSubject<Item | null>(null);
  private changesSubject = new BehaviorSubject<ItemEventChange[] | null>(null);
  private selectedHistoryItemSubject = new BehaviorSubject<HistoryItem | null>(
    null,
  );
  // Signal for when history grid should refresh (for AG-Grid infinite scroll)
  private historyRefreshTriggerSubject = new BehaviorSubject<number>(0);
  // Signal for when specific history items are removed (for incremental updates)
  private historyItemsRemovedSubject = new Subject<string[]>();
  // Signal for when new history items are added (for incremental updates without API call)
  private historyItemsAddedSubject = new Subject<HistoryItem[]>();
  // Signal for when AI quota should be refreshed (after icon generation)
  private aiQuotaRefreshSubject = new Subject<void>();
  // Signal for icon generation progress (SSE events during AI icon generation)
  private iconGenerationProgressSubject = new Subject<IconGenerationProgressEvent>();

  // ============= PUBLIC OBSERVABLES =============

  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();
  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();
  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ =
    this.selectedCategorySubject.asObservable();
  public readonly items$ = this.itemsSubject.asObservable();
  public readonly selectedItem$ = this.selectedItemSubject.asObservable();
  public readonly changes$ = this.changesSubject.asObservable();
  public readonly selectedHistoryItem$ =
    this.selectedHistoryItemSubject.asObservable();
  public readonly historyRefreshTrigger$ =
    this.historyRefreshTriggerSubject.asObservable();
  public readonly historyItemsRemoved$ =
    this.historyItemsRemovedSubject.asObservable();
  public readonly historyItemsAdded$ =
    this.historyItemsAddedSubject.asObservable();
  public readonly aiQuotaRefresh$ =
    this.aiQuotaRefreshSubject.asObservable();
  public readonly iconGenerationProgress$ =
    this.iconGenerationProgressSubject.asObservable();

  // ============= SAFETY GUARDS =============

  private _budgetId: string | null = null;
  private _lastEventTimestamp = 0;
  private _isRefreshing = false;

  // ============= CONSTRUCTOR =============

  private constructor() {
    this.setupSSEListeners();
  }

  static getInstance(): ApiStateManager {
    if (!ApiStateManager.instance) {
      ApiStateManager.instance = new ApiStateManager();
    }
    return ApiStateManager.instance;
  }

  // ============= ENTITY LOADER =============

  /**
   * Set the entity loader (called by ApiService after initialization)
   */
  setEntityLoader(loader: EntityLoader): void {
    this.entityLoader = loader;
  }

  // ============= BUDGET ID MANAGEMENT =============

  get budgetId(): string | null {
    return this._budgetId;
  }

  set budgetId(value: string | null) {
    this._budgetId = value;
    // Reset SSE guards when budget changes
    this._lastEventTimestamp = 0;
    this._isRefreshing = false;
  }

  // ============= SYNCHRONOUS GETTERS =============

  public get currentChanges(): ItemEventChange[] {
    return this.changesSubject.value || [];
  }

  public get currentBudgets(): Budget[] | null {
    return this.budgetsSubject.value;
  }

  public get currentSelectedBudget(): Budget | null {
    return this.selectedBudgetSubject.value;
  }

  public get currentAccounts(): Account[] | null {
    return this.accountsSubject.value;
  }

  public get currentSelectedAccount(): Account | null {
    return this.selectedAccountSubject.value;
  }

  public get currentCategories(): Category[] | null {
    return this.categoriesSubject.value;
  }

  public get currentSelectedCategory(): Category | null {
    return this.selectedCategorySubject.value;
  }

  public get currentItems(): Item[] | null {
    return this.itemsSubject.value;
  }

  public get currentSelectedItem(): Item | null {
    return this.selectedItemSubject.value;
  }

  public get currentSelectedHistoryItem(): HistoryItem | null {
    return this.selectedHistoryItemSubject.value;
  }

  // ============= STATE SETTERS =============

  setBudgets(budgets: Budget[] | null): void {
    this.budgetsSubject.next(budgets);
  }

  setSelectedBudget(budget: Budget | null): void {
    this.selectedBudgetSubject.next(budget);
  }

  setAccounts(accounts: Account[] | null): void {
    this.accountsSubject.next(accounts);
  }

  setSelectedAccount(account: Account | null): void {
    this.selectedAccountSubject.next(account);
  }

  setCategories(categories: Category[] | null): void {
    this.categoriesSubject.next(categories);
  }

  setSelectedCategory(category: Category | null): void {
    this.selectedCategorySubject.next(category);
  }

  setItems(items: Item[] | null): void {
    const normalized = items ? items.map(normalizeItemDates) : null;
    this.itemsSubject.next(normalized);
  }

  setSelectedItem(item: Item | null): void {
    const normalized = item ? normalizeItemDates(item) : null;
    this.selectedItemSubject.next(normalized);
  }

  setChanges(changes: ItemEventChange[] | null): void {
    console.log('[ApiStateManager] setChanges called with', changes?.length ?? 0, 'changes');
    if (changes?.length) {
      console.log('[ApiStateManager] setChanges data:', JSON.stringify(changes.slice(0, 5).map(c => ({
        schId: c.schId,
        itemId: c.itemId,
        pos: c.pos,
        payOn: c.payOn,
        sort: c.sort,
      })), null, 2));
    }
    // Normalize dates in changes (payOn, pdOn, and transaction dates)
    const normalized = changes ? changes.map(normalizeChangeDates) : null;
    this.changesSubject.next(normalized);
  }

  setSelectedHistoryItem(historyItem: HistoryItem | null): void {
    const normalized = historyItem ? normalizeHistoryDates(historyItem) : null;
    this.selectedHistoryItemSubject.next(normalized);
  }

  get historyRefreshCount(): number {
    return this.historyRefreshTriggerSubject.value;
  }

  triggerHistoryRefresh(): void {
    this.historyRefreshTriggerSubject.next(
      this.historyRefreshTriggerSubject.value + 1,
    );
  }

  setHistoryRefreshCount(value: number): void {
    this.historyRefreshTriggerSubject.next(value);
  }

  emitHistoryItemsRemoved(ids: string[]): void {
    this.historyItemsRemovedSubject.next(ids);
  }

  emitHistoryItemsAdded(items: HistoryItem[]): void {
    const normalized = items.map(normalizeHistoryDates);
    this.historyItemsAddedSubject.next(normalized);
  }

  emitAiQuotaRefresh(): void {
    this.aiQuotaRefreshSubject.next();
  }

  // ============= DATA MANAGEMENT =============

  /**
   * Clear all cached data (called on logout)
   */
  clearAllData(): void {
    this.budgetsSubject.next(null);
    this.selectedBudgetSubject.next(null);
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.itemsSubject.next(null);
    this.selectedItemSubject.next(null);
    this.changesSubject.next(null);
    this.selectedHistoryItemSubject.next(null);
    this._budgetId = null;
    this._lastEventTimestamp = 0;
    this._isRefreshing = false;
  }

  /**
   * Dispose of all subjects (called on app shutdown)
   */
  dispose(): void {
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.itemsSubject.complete();
    this.selectedItemSubject.complete();
    this.changesSubject.complete();
    this.selectedHistoryItemSubject.complete();
    this.historyRefreshTriggerSubject.complete();
    this.historyItemsRemovedSubject.complete();
    this.historyItemsAddedSubject.complete();
  }

  // ============= SSE SETUP =============

  /**
   * Set up SSE listeners for all entity types
   */
  private setupSSEListeners(): void {
    console.log('[SSE] Setting up SSE listeners');

    // Subscribe to system events
    dataSyncSSE.subscribe(
      'system.connected',
      this.handleReconnection.bind(this),
    );

    // Subscribe to all entity updates
    dataSyncSSE.subscribe('budget', this.handleBudgetUpdate.bind(this));
    dataSyncSSE.subscribe('account', this.handleAccountUpdate.bind(this));
    dataSyncSSE.subscribe('category', this.handleCategoryUpdate.bind(this));
    dataSyncSSE.subscribe('item', this.handleItemUpdate.bind(this));
    dataSyncSSE.subscribe('item-event', this.handleItemEventUpdate.bind(this));
    dataSyncSSE.subscribe('history', this.handleHistoryUpdate.bind(this));
    dataSyncSSE.subscribe('bulk', this.handleBulkUpdate.bind(this));
    dataSyncSSE.subscribe('composite', this.handleCompositeUpdate.bind(this));
    dataSyncSSE.subscribe('ai-quota', this.handleAiQuotaUpdate.bind(this));
    dataSyncSSE.subscribe('icon-generation-progress', this.handleIconGenerationProgress.bind(this));
    console.log(
      '[SSE] SSE listeners setup complete, isConnected:',
      dataSyncSSE.isConnected(),
    );
  }

  // ============= SSE HANDLERS =============

  /**
   * Handle SSE reconnection - refetch current budget data
   */
  private async handleReconnection(data: { connectionId: string }): Promise<void> {
    console.log('[SSE] Connection (re)established:', data.connectionId);

    // Get the currently selected budget
    const currentBudget = this.selectedBudgetSubject.value;
    if (!currentBudget) {
      console.log('[SSE] No budget selected, skipping reconnection refetch');
      return;
    }

    if (!this.entityLoader) {
      console.warn('[SSE] No entity loader set, cannot refetch');
      return;
    }

    console.log('[SSE] Refetching data for budget:', currentBudget.id);

    try {
      // Refetch all core data for the current budget
      await Promise.all([
        this.entityLoader.loadBudgets(),
        this.entityLoader.loadAccounts(),
        this.entityLoader.loadCategories(),
        this.entityLoader.loadItems(),
        this.entityLoader.loadChanges(),
      ]);

      console.log('[SSE] Reconnection refetch completed successfully');
    } catch (error) {
      console.error('[SSE] Error during reconnection refetch:', error);
      // Don't throw - let the app continue with cached data
    }
  }

  /**
   * Force refetch all data for current budget
   * Called when out-of-order SSE event detected
   */
  private async refetchCurrentBudget(): Promise<void> {
    if (!this._budgetId || this._isRefreshing) return;

    if (!this.entityLoader) {
      console.warn('[SSE] No entity loader set, cannot refetch');
      return;
    }

    this._isRefreshing = true;
    console.log('[SSE] Refetching all budget data due to out-of-order event');

    try {
      // Parallel fetch all data
      await Promise.all([
        this.entityLoader.loadAccounts(),
        this.entityLoader.loadCategories(),
        this.entityLoader.loadItems(),
        this.entityLoader.loadChanges(),
        // Note: History uses AG-Grid infinite scroll, manually trigger refresh
      ]);

      // Reset timestamp after successful refresh
      this._lastEventTimestamp = Date.now();
      console.log('[SSE] Budget data refetch complete');
    } catch (error) {
      console.error('[SSE] Refetch failed:', error);
    } finally {
      this._isRefreshing = false;
    }
  }

  /**
   * Common safety checks for SSE handlers
   * Returns true if event should be processed, false if it should be ignored
   */
  private shouldProcessEvent(
    eventBudgetId: string | undefined,
    eventTimestamp: string | undefined,
    eventType: string,
  ): boolean {
    // CRITICAL: Ignore events for non-selected budgets
    if (eventBudgetId !== this._budgetId) {
      console.log(`[SSE] Ignoring ${eventType} event - different budget`);
      return false;
    }

    // Ignore events during refresh
    if (this._isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return false;
    }

    // Out-of-order detection
    if (eventTimestamp) {
      const eventTime = new Date(eventTimestamp).getTime();

      if (eventTime < this._lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this._lastEventTimestamp).toISOString(),
            timeDiff: this._lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return false;
      }

      // Update timestamp tracker
      this._lastEventTimestamp = Math.max(this._lastEventTimestamp, eventTime);
    }

    return true;
  }

  private handleBudgetUpdate(event: BudgetChangeEvent): void {
    const budgets = this.budgetsSubject.value;
    if (!budgets) return;

    const data = event.data as Budget | null;

    switch (event.operation) {
      case 'created':
        if (data && !budgets.find((b) => b.id === data.id)) {
          this.budgetsSubject.next([...budgets, data]);
        }
        break;

      case 'updated':
        if (data) {
          const existingBudget = budgets.find((b) => b.id === data.id);

          if (existingBudget) {
            // Merge SSE data with existing budget to preserve fields not sent in SSE (like perm)
            const updatedBudgets = budgets.map((b) =>
              b.id === data.id ? { ...b, ...data } : b,
            );
            this.budgetsSubject.next(updatedBudgets);

            if (this.selectedBudgetSubject.value?.id === data.id) {
              const mergedBudget = {
                ...this.selectedBudgetSubject.value,
                ...data,
              };
              this.selectedBudgetSubject.next(mergedBudget);
            }
          } else {
            // Budget doesn't exist in list yet (newly shared budget) - add it
            this.budgetsSubject.next([...budgets, data]);
          }
        }
        break;

      case 'deleted':
        this.budgetsSubject.next(
          budgets.filter((b) => b.id !== event.entityId),
        );
        if (this.selectedBudgetSubject.value?.id === event.entityId) {
          this.selectedBudgetSubject.next(null);
        }
        break;
    }
  }

  private handleAccountUpdate(event: AccountChangeEvent): void {
    console.log('[SSE] Account event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    if (!this.shouldProcessEvent(event.budgetId, event.timestamp, 'account')) {
      return;
    }

    const accounts = this.accountsSubject.value;
    if (!accounts) return;

    const data = event.data as Account | null;

    switch (event.operation) {
      case 'created':
        if (data && !accounts.find((a) => a.id === data.id)) {
          this.accountsSubject.next([...accounts, data]);
        }
        break;

      case 'updated':
        if (data) {
          this.accountsSubject.next(
            accounts.map((a) =>
              a.id === data.id ? data : a,
            ),
          );
          if (this.selectedAccountSubject.value?.id === data.id) {
            this.selectedAccountSubject.next(data);
          }
        }
        break;

      case 'deleted':
        this.accountsSubject.next(
          accounts.filter((a) => a.id !== event.entityId),
        );
        if (this.selectedAccountSubject.value?.id === event.entityId) {
          this.selectedAccountSubject.next(null);
        }
        break;
    }
  }

  private handleCategoryUpdate(event: CategoryChangeEvent): void {
    console.log('[SSE] Category event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    if (!this.shouldProcessEvent(event.budgetId, event.timestamp, 'category')) {
      return;
    }

    const categories = this.categoriesSubject.value;
    if (!categories) return;

    const data = event.data as Category | null;

    switch (event.operation) {
      case 'created':
        if (data) {
          // Check if this might be replacing a temp ID from an optimistic update
          const hasTempId = categories.some((c) => c.id.startsWith('temp-'));
          const alreadyExists = categories.find(
            (c) => c.id === data.id,
          );

          if (hasTempId && !alreadyExists) {
            console.log(
              '[SSE] Replacing temp ID with real ID from created event',
            );
            // Replace the first temp ID category with the real one (with hierarchy rebuild)
            const tempCategory = categories.find((c) =>
              c.id.startsWith('temp-'),
            );
            const updated = categories.map((c) =>
              c.id === tempCategory?.id
                ? { ...data, children: [] as Category[] }
                : { ...c, children: [] as Category[] },
            );

            this.rebuildCategoryHierarchy(updated);
            this.categoriesSubject.next(updated);
          } else if (!alreadyExists) {
            // No temp ID - this is a create from another source, add it with hierarchy rebuild
            console.log(
              '[SSE] Adding category from created event (no temp ID)',
            );
            const updated = [
              ...categories,
              { ...data, children: [] as Category[] },
            ].map((c) => ({ ...c, children: [] as Category[] }));

            this.rebuildCategoryHierarchy(updated);
            this.categoriesSubject.next(updated);
          }
          // else: already exists, do nothing (prevents duplicates)
        }
        break;

      case 'updated':
        if (data) {
          // Update with hierarchy rebuild
          const updated = categories.map((c) =>
            c.id === data.id
              ? { ...data, children: [] as Category[] }
              : { ...c, children: [] as Category[] },
          );

          this.rebuildCategoryHierarchy(updated);
          this.categoriesSubject.next(updated);

          if (this.selectedCategorySubject.value?.id === data.id) {
            this.selectedCategorySubject.next(data);
          }
        }
        break;

      case 'deleted': {
        // Delete with hierarchy rebuild
        const updated = categories
          .filter((c) => c.id !== event.entityId)
          .map((c) => ({ ...c, children: [] as Category[] }));

        this.rebuildCategoryHierarchy(updated);
        this.categoriesSubject.next(updated);

        if (this.selectedCategorySubject.value?.id === event.entityId) {
          this.selectedCategorySubject.next(null);
        }
        break;
      }
    }
  }

  /**
   * Rebuild category hierarchy in place
   * Sorts by sort field and rebuilds parent-child relationships
   */
  private rebuildCategoryHierarchy(categories: Category[]): void {
    // Sort by sort field
    categories.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

    // Rebuild the hierarchy
    for (const cat of categories) {
      if (cat.par) {
        const parent = categories.find((c) => c.id === cat.par);
        if (parent) {
          parent.children!.push(cat);
        }
      }
    }
  }

  private handleItemUpdate(event: ItemChangeEvent): void {
    console.log('[SSE] Item event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    if (!this.shouldProcessEvent(event.budgetId, event.timestamp, 'item')) {
      return;
    }

    const items = this.itemsSubject.value;
    if (!items) return;

    // Normalize dates in incoming item data
    const rawData = event.data as Item | null;
    const data = rawData ? normalizeItemDates(rawData) : null;

    switch (event.operation) {
      case 'created':
        if (data && !items.find((i) => i.id === data.id)) {
          this.itemsSubject.next([...items, data]);
        }
        break;

      case 'updated':
        if (data) {
          this.itemsSubject.next(
            items.map((i) => (i.id === data.id ? data : i)),
          );
          if (this.selectedItemSubject.value?.id === data.id) {
            this.selectedItemSubject.next(data);
          }
        }
        break;

      case 'deleted':
        this.itemsSubject.next(items.filter((i) => i.id !== event.entityId));
        if (this.selectedItemSubject.value?.id === event.entityId) {
          this.selectedItemSubject.next(null);
        }
        break;
    }
  }

  private handleItemEventUpdate(event: ItemEventChangeEvent): void {
    console.log('[SSE] Item event change received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      entityId: event.entityId,
      itemId: event.itemId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    if (
      !this.shouldProcessEvent(event.budgetId, event.timestamp, 'item-event')
    ) {
      return;
    }

    const changes = this.changesSubject.value;
    if (!changes) {
      return;
    }

    // Normalize dates in incoming change data
    const data = normalizeChangeDates(event.data as ItemEventChange);

    console.log('[SSE:item-event] Processing change data:', {
      schId: data.schId,
      itemId: data.itemId,
      pos: data.pos,
      payOn: data.payOn,
      sort: data.sort,
      operation: event.operation,
    });

    // Changes are keyed by schId + pos (schedule-level positions)
    switch (event.operation) {
      case 'created':
        // Add if not already present
        if (
          !changes.find(
            (c) =>
              c.schId === data.schId && c.pos === data.pos,
          )
        ) {
          this.changesSubject.next([...changes, data]);
        }
        break;

      case 'updated': {
        // Update if exists, add if doesn't (upsert behavior)
        const existingIndex = changes.findIndex(
          (c) =>
            c.schId === data.schId && c.pos === data.pos,
        );

        console.log('[SSE:item-event] existingIndex:', existingIndex);

        if (existingIndex >= 0) {
          const existing = changes[existingIndex];

          // Conflict resolution: Only apply update if incoming data is newer
          // This prevents stale SSE events from overwriting recent local changes
          if (data.upd && existing.upd) {
            const incomingTime = new Date(data.upd).getTime();
            const existingTime = new Date(existing.upd).getTime();

            if (incomingTime < existingTime) {
              console.log('[SSE] Ignoring stale item event update:', {
                schId: data.schId,
                pos: data.pos,
                incomingTime: new Date(incomingTime).toISOString(),
                existingTime: new Date(existingTime).toISOString(),
                timeDiff: existingTime - incomingTime,
              });
              return; // Don't apply stale update
            }
          }

          // Backend now sends complete data in SSE events (COALESCE preserves existing fields)
          // So we can safely replace the entire object
          this.changesSubject.next(
            changes.map((c) =>
              c.schId === data.schId && c.pos === data.pos
                ? data
                : c,
            ),
          );
        } else {
          this.changesSubject.next([...changes, data]);
        }
        break;
      }

      case 'deleted':
        // Remove by schId + position (schedule-level positions)
        console.log('[SSE:item-event] Deleting change:', {
          schId: data.schId,
          pos: data.pos,
        });
        this.changesSubject.next(
          changes.filter(
            (c) => !(c.schId === data.schId && c.pos === data.pos),
          ),
        );
        break;
    }
  }

  private handleHistoryUpdate(event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    entityId: string;
  }): void {
    console.log('[SSE] History event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      entityId: event.entityId,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    if (!this.shouldProcessEvent(event.budgetId, event.timestamp, 'history')) {
      return;
    }

    // History uses AG-Grid infinite scroll with server-side pagination and filtering.
    // We can't modify historySubject directly because:
    // 1. The grid uses its own datasource that fetches from API with filters
    // 2. historySubject doesn't respect user's current search/status filters
    // 3. AG-Grid won't see changes to historySubject anyway
    //
    // Instead, we trigger a refresh of the grid's datasource so it refetches
    // from the API with the current filters applied.

    // Increment the trigger to signal that the history grid should refresh
    this.historyRefreshTriggerSubject.next(
      this.historyRefreshTriggerSubject.value + 1,
    );
  }

  private handleBulkUpdate(event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    changes?: Array<{
      entityType: string;
      entityId: string;
      data?: unknown;
      itemId?: string;
    }>;
  }): void {
    console.log('[SSE] Bulk event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      changeCount: event.changes?.length || 0,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    if (event.budgetId && event.budgetId !== this._budgetId) {
      console.log('[SSE] Ignoring bulk event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this._isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection - check all entity timestamps
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this._lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this._lastEventTimestamp).toISOString(),
            timeDiff: this._lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this._lastEventTimestamp = Math.max(this._lastEventTimestamp, eventTime);
    }

    // Bulk events contain multiple changes to process efficiently
    // event.changes is an array of { entityType, entityId, data }
    if (!event.changes || !Array.isArray(event.changes)) {
      console.warn('[SSE] Bulk event missing changes array');
      return;
    }

    // Group changes by entity type for efficient batch updates
    const budgetChanges = event.changes.filter(
      (c) => c.entityType === 'budget',
    );
    const accountChanges = event.changes.filter(
      (c) => c.entityType === 'account',
    );
    const categoryChanges = event.changes.filter(
      (c) => c.entityType === 'category',
    );
    const itemChanges = event.changes.filter((c) => c.entityType === 'item');
    const itemEventChanges = event.changes.filter(
      (c) => c.entityType === 'item-event',
    );

    // Update each entity type in batch
    if (budgetChanges.length > 0) {
      const current = this.budgetsSubject.value;
      if (current) {
        const updated = current.map((budget) => {
          const change = budgetChanges.find((c) => c.entityId === budget.id);
          return change && change.data ? (change.data as Budget) : budget;
        });
        this.budgetsSubject.next(updated);
      }
    }

    if (accountChanges.length > 0) {
      const current = this.accountsSubject.value;
      if (current) {
        const updated = current.map((account) => {
          const change = accountChanges.find((c) => c.entityId === account.id);
          return change && change.data ? (change.data as Account) : account;
        });
        this.accountsSubject.next(updated);
      }
    }

    if (categoryChanges.length > 0) {
      const current = this.categoriesSubject.value;
      if (current) {
        const updated = current.map((category) => {
          const change = categoryChanges.find(
            (c) => c.entityId === category.id,
          );
          return change && change.data ? (change.data as Category) : category;
        });
        this.categoriesSubject.next(updated);
      }
    }

    if (itemChanges.length > 0) {
      const current = this.itemsSubject.value;
      if (current) {
        const updated = current.map((item) => {
          const change = itemChanges.find((c) => c.entityId === item.id);
          // Normalize dates in incoming item data
          return change && change.data ? normalizeItemDates(change.data as Item) : item;
        });
        this.itemsSubject.next(updated);
      }
    }

    if (itemEventChanges.length > 0) {
      // Item event changes are keyed by schId + position (schedule-level positions)
      const current = this.changesSubject.value;
      if (current) {
        let updated = [...current];

        for (const change of itemEventChanges) {
          if (change.data) {
            // Normalize dates in incoming change data
            const changeData = normalizeChangeDates(change.data as ItemEventChange);

            console.log('[SSE:bulk] Processing item-event change:', {
              schId: changeData.schId,
              itemId: changeData.itemId,
              pos: changeData.pos,
              payOn: changeData.payOn,
              sort: changeData.sort,
            });

            // Upsert: update if exists, add if new (keyed by schId + pos)
            const index = updated.findIndex(
              (c) =>
                c.schId === changeData.schId &&
                c.pos === changeData.pos,
            );

            console.log('[SSE:bulk] Found existing change at index:', index);

            if (index >= 0) {
              updated[index] = changeData;
            } else {
              updated.push(changeData);
            }
          } else {
            // Deletion (data is empty/null) - use schId from the event
            console.log('[SSE:bulk] Deleting change:', {
              itemId: change.itemId,
              entityId: change.entityId,
            });
            updated = updated.filter(
              (c) => !(c.itemId === change.itemId && c.pos === Number(change.entityId)),
            );
          }
        }

        this.changesSubject.next(updated);
      }
    }
  }

  private handleCompositeUpdate(event: {
    budgetId?: string;
    timestamp?: string;
    operation: string;
    correlationId?: string;
    affectedEntities?: {
      budgets?: string[];
      accounts?: string[];
      categories?: string[];
      items?: string[];
      history?: string[];
      changeRecords?: string[];
    };
    data?: {
      items?: Item[];
      accounts?: Account[];
      history?: HistoryItem[];
      updatedChangeRecords?: ItemEventChange[];
    };
  }): void {
    console.log('[SSE] Composite event received:', {
      eventBudgetId: event.budgetId,
      selectedBudgetId: this._budgetId,
      operation: event.operation,
      correlationId: event.correlationId,
      affectedEntities: event.affectedEntities,
      timestamp: event.timestamp,
      lastEventTimestamp: new Date(this._lastEventTimestamp).toISOString(),
    });

    // CRITICAL: Ignore events for non-selected budgets
    // Note: Composite events for budget deletion don't have budgetId set (the budget is being deleted)
    // so we need to handle that case specially
    if (event.budgetId && event.budgetId !== this._budgetId) {
      console.log('[SSE] Ignoring composite event - different budget');
      return;
    }

    // Ignore events during refresh
    if (this._isRefreshing) {
      console.log('[SSE] Ignoring event - currently refreshing');
      return;
    }

    // Out-of-order detection
    if (event.timestamp) {
      const eventTime = new Date(event.timestamp).getTime();

      if (eventTime < this._lastEventTimestamp) {
        console.warn(
          '[SSE] OUT OF ORDER EVENT DETECTED - Force refreshing budget',
          {
            eventTime: new Date(eventTime).toISOString(),
            lastEventTime: new Date(this._lastEventTimestamp).toISOString(),
            timeDiff: this._lastEventTimestamp - eventTime,
          },
        );

        // Force full refresh - guarantees consistency
        this.refetchCurrentBudget();
        return;
      }

      // Update timestamp tracker
      this._lastEventTimestamp = Math.max(this._lastEventTimestamp, eventTime);
    }

    // Composite events affect multiple entity types
    // affectedEntities: { budgets?: string[], items?: string[], accounts?: string[], history?: string[], ... }
    if (!event.affectedEntities) return;

    const {
      budgets: budgetIds,
      accounts: accountIds,
      categories: categoryIds,
      items: itemIds,
      history: historyIds,
      changeRecords: changeRecordKeys, // Format: "itemId|pos" - changes to remove
    } = event.affectedEntities;

    // Handle budget deletions
    if (budgetIds && budgetIds.length > 0 && event.operation === 'deleted') {
      const budgets = this.budgetsSubject.value;
      if (budgets) {
        const updatedBudgets = budgets.filter((b) => !budgetIds.includes(b.id));
        this.budgetsSubject.next(updatedBudgets);

        // Clear selected budget if it was deleted
        if (
          this.selectedBudgetSubject.value &&
          budgetIds.includes(this.selectedBudgetSubject.value.id)
        ) {
          this.selectedBudgetSubject.next(null);
        }
      }
    }

    // Handle account deletions
    if (accountIds && accountIds.length > 0 && event.operation === 'deleted') {
      const accounts = this.accountsSubject.value;
      if (accounts) {
        const updatedAccounts = accounts.filter(
          (a) => !accountIds.includes(a.id),
        );
        this.accountsSubject.next(updatedAccounts);

        // Clear selected account if it was deleted
        if (
          this.selectedAccountSubject.value &&
          accountIds.includes(this.selectedAccountSubject.value.id)
        ) {
          this.selectedAccountSubject.next(null);
        }
      }
    }

    // Handle category deletions
    if (
      categoryIds &&
      categoryIds.length > 0 &&
      event.operation === 'deleted'
    ) {
      const categories = this.categoriesSubject.value;
      if (categories) {
        const updatedCategories = categories.filter(
          (c) => !categoryIds.includes(c.id),
        );
        this.categoriesSubject.next(updatedCategories);

        // Clear selected category if it was deleted
        if (
          this.selectedCategorySubject.value &&
          categoryIds.includes(this.selectedCategorySubject.value.id)
        ) {
          this.selectedCategorySubject.next(null);
        }
      }
    }

    // Handle item deletions (explicit delete)
    const isItemRemoval = event.operation === 'deleted';

    if (itemIds && itemIds.length > 0 && isItemRemoval) {
      const items = this.itemsSubject.value;
      if (items) {
        const updatedItems = items.filter((i) => !itemIds.includes(i.id));
        this.itemsSubject.next(updatedItems);

        // Clear selected item if it was deleted
        if (
          this.selectedItemSubject.value &&
          itemIds.includes(this.selectedItemSubject.value.id)
        ) {
          this.selectedItemSubject.next(null);
        }
      }
    }

    // Handle updates/creations - use data from event if available, otherwise fetch
    // This handles operations like resolve/delete where multiple entities are updated
    if (
      event.operation === 'updated' ||
      event.operation === 'created' ||
      event.operation === 'historyUndone'
    ) {
      console.log(
        '[SSE] Composite event - affected entities:',
        JSON.stringify(
          {
            items: itemIds,
            accounts: accountIds,
            history: historyIds,
            categories: categoryIds,
            budgets: budgetIds,
            hasData: !!event.data,
          },
          null,
          2,
        ),
      );

      // If event includes data, update state directly (SCALABILITY: prevents N clients × M requests)
      if (event.data) {
        console.log(
          '[SSE] Event includes data, updating state directly without fetching',
        );

        // Update items from event data (for undo operations where items reappear)
        if (event.data.items && event.data.items.length > 0) {
          const items = this.itemsSubject.value || [];
          // Normalize dates in incoming items
          const incomingItems = (event.data.items as Item[]).map(normalizeItemDates);

          // Create a map of existing items for O(1) lookup
          const itemMap = new Map(items.map((i) => [i.id, i]));

          // Update or add incoming items
          incomingItems.forEach((item) => {
            itemMap.set(item.id, item);
          });

          // Convert back to array and sort
          const updated = Array.from(itemMap.values()).sort(
            (a, b) => (a.sort || 0) - (b.sort || 0),
          );

          this.itemsSubject.next(updated);
          console.log(
            '[SSE] Updated/Added',
            event.data.items.length,
            'items from event data',
          );
        }

        // Update accounts from event data
        if (event.data.accounts && event.data.accounts.length > 0) {
          const accounts = this.accountsSubject.value;
          if (accounts) {
            const incomingAccounts = event.data.accounts as Account[];
            const updated = accounts.map((a) => {
              const eventAccount = incomingAccounts.find(
                (ea) => ea.id === a.id,
              );
              return eventAccount ? eventAccount : a;
            });
            this.accountsSubject.next(updated);
            console.log(
              '[SSE] Updated',
              event.data.accounts.length,
              'accounts from event data',
            );
          }
        }

        // Handle history items
        if (historyIds && historyIds.length > 0) {
          const historyDataIds = new Set(
            (event.data.history || []).map((h) => h.id),
          );
          // IDs in affectedEntities but not in data were removed
          const removedIds = historyIds.filter((id) => !historyDataIds.has(id));
          if (removedIds.length > 0) {
            console.log('[SSE] History items removed:', removedIds);
            this.historyItemsRemovedSubject.next(removedIds);
          }

          // If new history items were added, emit them for incremental update
          // (HistoryPage will filter based on current status/search filters)
          if (event.data.history && event.data.history.length > 0) {
            // Normalize dates in incoming history items
            const incomingHistory = (event.data.history as HistoryItem[]).map(normalizeHistoryDates);
            console.log(
              '[SSE] History items added/updated:',
              incomingHistory.length,
            );
            this.historyItemsAddedSubject.next(incomingHistory);
          }
        }

        // Handle resolved changes - remove from local state (SCALABLE: no API call)
        // changeRecordKeys format: ["itemId|pos", "itemId|pos", ...]
        if (changeRecordKeys && changeRecordKeys.length > 0) {
          const changes = this.changesSubject.value;
          if (changes) {
            // Parse keys and create a Set for O(1) lookup
            const keysToRemove = new Set(changeRecordKeys);
            const updated = changes.filter(
              (c) => !keysToRemove.has(`${c.itemId}|${c.pos}`),
            );
            console.log(
              '[SSE] Removed',
              changes.length - updated.length,
              'resolved changes from local state',
            );
            this.changesSubject.next(updated);
          }
        }

        // Handle updated change records (tracking items with new transactions but not resolved)
        // These need to be UPDATED in local state, not removed
        if (
          event.data.updatedChangeRecords &&
          event.data.updatedChangeRecords.length > 0
        ) {
          const changes = this.changesSubject.value || [];
          // Normalize dates in incoming change records
          const incomingChanges = (event.data.updatedChangeRecords as ItemEventChange[]).map(normalizeChangeDates);

          // Create a map of existing changes for O(1) lookup
          const changeMap = new Map(
            changes.map((c) => [`${c.itemId}|${c.pos}`, c]),
          );

          // Update or add incoming changes
          incomingChanges.forEach((change) => {
            changeMap.set(`${change.itemId}|${change.pos}`, change);
          });

          // Convert back to array
          const updated = Array.from(changeMap.values());
          console.log(
            '[SSE] Updated',
            incomingChanges.length,
            'change records with new transactions',
          );
          this.changesSubject.next(updated);
        }
        // No loadChanges() call - data is already included in SSE event
      } else {
        // Fallback: event doesn't include data, fetch from API (legacy behavior)
        console.log(
          '[SSE] Event does NOT include data, falling back to API fetches',
        );

        if (!this.entityLoader) {
          console.warn('[SSE] No entity loader set, cannot fetch');
          return;
        }

        const reloadPromises: Promise<void>[] = [];

        // Reload items if affected (e.g., res/del arrays updated)
        if (itemIds && itemIds.length > 0) {
          console.log('[SSE] Reloading items for composite event');
          reloadPromises.push(this.entityLoader.loadItems());
        }

        // Reload accounts if affected (e.g., balance updated)
        if (accountIds && accountIds.length > 0) {
          console.log(
            '[SSE] Reloading accounts for composite event, accountIds:',
            accountIds,
          );
          reloadPromises.push(this.entityLoader.loadAccounts());
        }

        // History is handled by SSE historyRefreshTrigger$ for AG-Grid refresh
        // No need to reload history here

        // Reload changes (always reload when composite event occurs, as changes may be affected)
        console.log('[SSE] Reloading changes for composite event');
        reloadPromises.push(this.entityLoader.loadChanges());

        // Execute all reloads in parallel
        if (reloadPromises.length > 0) {
          console.log(
            '[SSE] Executing',
            reloadPromises.length,
            'reload promises',
          );
          Promise.all(reloadPromises).catch((error) => {
            console.error(
              'Error reloading entities after composite update:',
              error,
            );
          });
        }
      }
    }
  }

  /**
   * Handle AI quota update events from SSE
   * This enables real-time quota sync across multiple browser sessions
   */
  private handleAiQuotaUpdate(event: {
    data: {
      percentUsed: number;
      usedCents: number;
      limitCents: number;
      remainingCents: number;
    };
  }): void {
    console.log('[SSE] AI quota update received:', event.data);
    // Emit the refresh event to notify subscribers (e.g., HamburgerMenu)
    this.emitAiQuotaRefresh();
  }

  /**
   * Handle icon generation progress events from SSE
   * Emits progress updates during AI icon generation
   */
  private handleIconGenerationProgress(event: IconGenerationProgressEvent): void {
    console.log('[SSE] Icon generation progress received:', {
      iconSetId: event.iconSetId,
      iconKey: event.iconKey,
      step: event.step,
      status: event.status,
    });
    // Emit the progress event to notify subscribers (e.g., useIconGeneration hook)
    this.iconGenerationProgressSubject.next(event);
  }
}
