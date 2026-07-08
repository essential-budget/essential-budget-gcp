import { Observable } from 'rxjs';
import {
  User,
  Budget,
  Account,
  Category,
  Item,
  ItemEvent,
  ItemEventChange,
  HistoryItem,
  Schedule,
  GridItemEvent,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import { User as FirebaseUser } from 'firebase/auth';
import { ColDef } from 'ag-grid-community';
import {
  HistoryOptions,
  HistoryService,
} from '@/features/budget-tracker/history/repositories/HistoryService';
import { FetchResult } from '@/features/budget-tracker/history/cache/ResolvedHistoryCache';
import type {
  BudgetShareResponse,
  PermissionLevel,
  PublicBudgetDetails,
} from '@my-eb-app/shared/schemas';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import type { BudgetBootstrapInclude } from './BudgetEntryBootstrapService';

export interface BudgetSelectionOptions {
  entryPath?: string;
  include?: BudgetBootstrapInclude[];
}

export interface IBudgetTrackerService {
  // Observable streams (including missing ones from data.service)
  readonly user$: Observable<User | null>;
  readonly budgetCreationUsage$: Observable<{
    used: number;
    limit: number;
  } | null>;
  readonly budgets$: Observable<Budget[] | null>;
  readonly selectedBudget$: Observable<Budget | null>;
  readonly accounts$: Observable<Account[] | null>;
  readonly selectedAccount$: Observable<Account | null>;
  readonly categories$: Observable<Category[] | null>;
  readonly selectedCategory$: Observable<Category | null>;
  readonly items$: Observable<Item[] | null>;
  readonly selectedItem$: Observable<Item | null>;
  // Raw item events (no headers, no totals, includes resolved)
  readonly itemEvents$: Observable<ItemEvent[]>;
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  readonly nonResolvedEvents$: Observable<ItemEvent[]>;
  // Planner events (resolved filtered out + headers) - for PlannerGrid
  readonly plannerEvents$: Observable<GridItemEvent[]>;
  readonly selectedItemEvent$: Observable<ItemEvent | null>;
  readonly itemChanges$: Observable<ItemEventChange[] | null>;
  readonly selectedHistoryItem$: Observable<HistoryItem | null>;
  readonly headerType$: Observable<PlannerHeaderType>;
  /** @deprecated Use forecastYears$ instead */
  readonly forecastMonths$: Observable<number>;
  readonly forecastYears$: Observable<number>;
  /** Emits budget ID when user loses access to a budget (access revoked via SSE) */
  readonly budgetAccessRevoked$: Observable<string>;
  /**
   * Map of event keys (`${itemId}_${pos}`) to full ItemEvent data for optimistically resolved events.
   * Used by charts to immediately show resolved state before API confirms.
   * Stores full event data so charts can display the event even after ItemEventState removes it.
   */
  readonly optimisticallyResolved$: Observable<Map<string, ItemEvent>>;
  /** Synchronous access to current optimistic state (for useSyncExternalStore) */
  getOptimisticallyResolved(): Map<string, ItemEvent>;
  /**
   * Map of event keys (`${itemId}_${pos}`) to ItemEvent for events being undone.
   * Used by charts to show the scheduled event while undo is processing.
   * Stores full event data so charts can display the event immediately.
   */
  readonly optimisticallyUnresolved$: Observable<Map<string, ItemEvent>>;
  /** Synchronous access to current optimistic undo state (for useSyncExternalStore) */
  getOptimisticallyUnresolved(): Map<string, ItemEvent>;
  /** Clears a specific entry from optimisticallyUnresolved (called when scheduled event appears in itemEvents) */
  clearOptimisticUndo(eventKey: string): void;
  /** Emits when new history items are added (via SSE after resolution) */
  readonly historyItemsAdded$: Observable<HistoryItem[]>;
  /** Emits when history items are removed (via SSE after undo) */
  readonly historyItemsRemoved$: Observable<string[]>;
  /** Emits on ANY SSE reconnection - used by charts to reset and refetch */
  readonly sseReconnected$: Observable<void>;

  // User Operations
  ensureUserReady(fbUser: FirebaseUser): Promise<void>;
  setUser(fbUser: FirebaseUser): Promise<void>;
  updateUserProfile(user: User): Promise<void>;

  // Budget Operations
  selectBudget(
    budgetId: string,
    options?: BudgetSelectionOptions,
  ): Promise<void>;
  /**
   * Preview a budget without loading child data (accounts, categories, items, changes).
   * Sets the selectedBudget observable which triggers theme loading.
   * Use this for row selection in the budgets grid.
   */
  previewBudget(budgetId: string | null): Promise<void>;
  /**
   * Refreshes data for the currently selected budget.
   * Used by useAppLifecycle for multi-tab sync on focus.
   * Unlike selectBudget(), this always fetches fresh data even if already selected.
   */
  refreshCurrentBudget(): Promise<void>;
  saveBudget(
    budget: Budget,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void>;
  loadBudgets(): Promise<void>;
  loadBudgetsOrThrow(): Promise<Budget[]>;
  deleteBudget(budgetId: string, opts?: ApiCallOptions): Promise<void>;
  leaveBudget(budgetId: string, opts?: ApiCallOptions): Promise<void>;
  reorderBudgets(budgetId: string, newPosition: number): Promise<void>;

  // Budget Sharing Operations
  shareBudget(
    budgetId: string,
    email: string,
    permission?: PermissionLevel,
  ): Promise<BudgetShareResponse>;
  getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]>;
  updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel,
  ): Promise<BudgetShareResponse>;
  revokeShare(budgetId: string, userFirebaseUid: string): Promise<void>;
  makeBudgetPublic(budgetId: string): Promise<void>;
  makeBudgetPrivate(budgetId: string): Promise<void>;
  makeBudgetShared(budgetId: string): Promise<void>;

  // Public Budget Operations
  getPublicBudget(budgetId: string): Promise<PublicBudgetDetails | null>;
  addPublicBudget(budgetId: string): Promise<void>;
  removePublicBudget(budgetId: string, opts?: ApiCallOptions): Promise<void>;
  hasAddedPublicBudget(budgetId: string): Promise<boolean>;

  // Account Operations
  selectAccount(accountId: string): void;
  saveAccount(
    account: Account,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void>;
  deleteAccount(
    accountId: string,
    replacementAccountId?: string,
    opts?: ApiCallOptions,
  ): Promise<void>;
  reorderAccounts(accountId: string, newPosition: number): Promise<void>;

  // Category Operations
  selectCategory(categoryId: string): void;
  saveCategory(
    category: Category,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<void>;
  deleteCategory(
    categoryId: string,
    replacementCategoryId?: string,
    opts?: ApiCallOptions,
  ): Promise<void>;
  reorderCategories(categoryId: string, newPosition: number): Promise<void>;
  makeTopLevelCategory(categoryId: string): Promise<void>;
  makeSubcategory(categoryId: string): Promise<void>;
  addSuggestedCategories(): Promise<void>;
  getDefaultCategory(): Category;
  getCategoryChildren(categoryId: string): Promise<Category[]>;
  /**
   * Updates multiple categories at once, maintaining sort order and parent relationships
   * @param categories Categories to update
   */
  updateCategories(categories: Category[]): Promise<void>;

  // Item Operations
  selectItem(itemId: string | null): Promise<void>;
  saveItem(item: Item, select?: boolean, opts?: ApiCallOptions): Promise<void>;
  /**
   * Send a partial item update without going through the full saveItem flow.
   * Skips the duplicate-name check (which only applies when nm changes) and
   * the optimistic re-select. Use when only a subset of fields needs to
   * change — e.g., the Compare Budget "Update" action that only sets the
   * first schedule's amount.
   */
  updateItem(
    itemId: string,
    updates: Partial<Item>,
    opts?: ApiCallOptions,
  ): Promise<void>;
  deleteItem(itemId: string, opts?: ApiCallOptions): Promise<void>;
  reorderItems(itemId: string, newPosition: number): Promise<void>;
  getChangesCountForItem(itemId: string): number;
  getChangesForSchedule(scheduleId: string): ItemEventChange[];
  deleteChangesForSchedule(scheduleId: string): Promise<void>;

  // Schedule Operations
  addScheduleToItem(itemId: string, schedule: Schedule): Promise<void>;
  updateScheduleInItem(
    itemId: string,
    scheduleIndex: number,
    schedule: Schedule,
  ): Promise<void>;
  removeScheduleFromItem(itemId: string, scheduleIndex: number): Promise<void>;

  // Item Event Operations
  selectItemEvent(itemEvent: ItemEvent | null): void;
  deleteItemEvent(event: ItemEvent, opts?: ApiCallOptions): Promise<void>;
  payItemEvent(opts?: ApiCallOptions): Promise<void>;
  resolveItemEvent(opts?: ApiCallOptions): Promise<void>;
  resolveItemEventManually(opts?: ApiCallOptions): Promise<void>;
  needsBalanceConfirmation(itemEvent: ItemEvent): boolean;
  saveItemEventChange(
    event: ItemEvent,
    eventChange: Partial<ItemEventChange>,
    opts?: ApiCallOptions,
  ): Promise<void>;
  batchUpdateItemEventChanges(changes: Array<ItemEventChange>): Promise<void>;

  deleteChangeForItemEvent(
    itemId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void>;
  getChangeFromEvent(event: ItemEvent): Promise<ItemEventChange | null>;

  // History Operations
  selectHistoryItem(historyItemId: string | null): void;
  // createHistoryItem(event: ItemEvent, deleted?: boolean): Promise<void>;

  // Resolved History Cache Operations
  /** Check if all specified years are cached in the resolved history cache */
  areHistoryYearsCached(years: number[]): boolean;
  /** Check if any of the specified years are currently being fetched */
  areHistoryYearsFetching(years: number[]): boolean;
  /** Ensure the specified years are cached, fetching if needed */
  ensureHistoryYearsCached(years: number[]): Promise<FetchResult>;
  /** Get cached resolved history items for multiple years */
  getHistoryItemsForYears(years: number[]): HistoryItem[];
  /** Clear the resolved history cache */
  clearResolvedHistoryCache(): void;
  /** Get the date range of history items (earliest and latest dates) */
  getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }>;

  recalculateItemEvents(
    headerType?: PlannerHeaderType,
    forecastMonths?: number,
  ): Promise<void>;
  getCurrentItemEvents(): GridItemEvent[];

  getItemEventsExportData(columns: ColDef[]): Promise<any[]>;

  // Planner Operations
  setHeaderType(headerType: PlannerHeaderType): Promise<void>;
  /** @deprecated Use setForecastYears instead */
  setForecastMonths(months: number): Promise<void>;
  setForecastYears(years: number): Promise<void>;
  reorderItemEvent(eventId: string, toIndex: number): void;
  reorderItemEventToDate(
    eventId: string,
    targetDate: Date,
    insertAfterEventId: string | null,
    opts?: ApiCallOptions,
  ): Promise<void>;

  // History Operations
  getHistoryItemsWithCursor(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<any>;

  clearUser(): void;

  // Service Access
  getHistoryRepository(): HistoryService;

  // Service Lifecycle
  dispose(): void;
}
