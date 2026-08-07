/**
 * IBudgetTrackerService - the budget service facade contract (Flow-named
 * members are canonical since the Item -> Flow rename, slice 2.1; the
 * deprecated Item-named members at the bottom delegate to them).
 *
 * coverage-ignore-file: type-only module (interface declarations, no runtime
 * code).
 */
import { Observable } from 'rxjs';
import {
  User,
  Budget,
  Account,
  Category,
  Flow,
  FlowEvent,
  FlowEventChange,
  HistoryItem,
  Schedule,
  GridFlowEvent,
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
  readonly flows$: Observable<Flow[] | null>;
  readonly selectedFlow$: Observable<Flow | null>;
  // Raw flow events (no headers, no totals, includes resolved)
  readonly flowEvents$: Observable<FlowEvent[]>;
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  readonly nonResolvedEvents$: Observable<FlowEvent[]>;
  // Planner events (resolved filtered out + headers) - for PlannerGrid
  readonly plannerEvents$: Observable<GridFlowEvent[]>;
  readonly selectedFlowEvent$: Observable<FlowEvent | null>;
  readonly flowEventChanges$: Observable<FlowEventChange[] | null>;
  readonly selectedHistoryItem$: Observable<HistoryItem | null>;
  readonly headerType$: Observable<PlannerHeaderType>;
  /** @deprecated Use forecastYears$ instead */
  readonly forecastMonths$: Observable<number>;
  readonly forecastYears$: Observable<number>;
  /** Emits budget ID when user loses access to a budget (access revoked via SSE) */
  readonly budgetAccessRevoked$: Observable<string>;
  /**
   * Map of event keys (`${itemId}_${pos}`) to full FlowEvent data for optimistically resolved events.
   * Used by charts to immediately show resolved state before API confirms.
   * Stores full event data so charts can display the event even after FlowEventState removes it.
   */
  readonly optimisticallyResolved$: Observable<Map<string, FlowEvent>>;
  /** Synchronous access to current optimistic state (for useSyncExternalStore) */
  getOptimisticallyResolved(): Map<string, FlowEvent>;
  /**
   * Map of event keys (`${itemId}_${pos}`) to FlowEvent for events being undone.
   * Used by charts to show the scheduled event while undo is processing.
   * Stores full event data so charts can display the event immediately.
   */
  readonly optimisticallyUnresolved$: Observable<Map<string, FlowEvent>>;
  /** Synchronous access to current optimistic undo state (for useSyncExternalStore) */
  getOptimisticallyUnresolved(): Map<string, FlowEvent>;
  /** Clears a specific entry from optimisticallyUnresolved (called when scheduled event appears in flowEvents) */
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
  selectBudget(budgetId: string): Promise<void>;
  /**
   * Select a budget and hydrate only the access context needed by routes that
   * do not consume planner entities. This never replaces full selectBudget().
   */
  selectBudgetContext(budgetId: string): Promise<void>;
  getCurrentBudgetId(): string | null;
  hasBudgetContext(budgetId: string): boolean;
  hasCoreBudgetData(budgetId: string): boolean;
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
  /**
   * Saves a budget (create when `budget.id` is empty, update otherwise).
   * @returns The created budget (with its server-assigned id) for creates;
   *          undefined for updates.
   */
  saveBudget(
    budget: Budget,
    select?: boolean,
    opts?: ApiCallOptions,
  ): Promise<Budget | undefined>;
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

  // Flow (budget parent) Operations
  selectFlow(flowId: string | null): Promise<void>;
  saveFlow(item: Flow, select?: boolean, opts?: ApiCallOptions): Promise<void>;
  /**
   * Send a partial flow update without going through the full saveFlow flow.
   * Skips the duplicate-name check (which only applies when nm changes) and
   * the optimistic re-select. Use when only a subset of fields needs to
   * change — e.g., the Compare Budget "Update" action that only sets the
   * first schedule's amount.
   */
  updateFlow(
    flowId: string,
    updates: Partial<Flow>,
    opts?: ApiCallOptions,
  ): Promise<void>;
  deleteFlow(flowId: string, opts?: ApiCallOptions): Promise<void>;
  reorderFlows(flowId: string, newPosition: number): Promise<void>;
  getChangesCountForFlow(flowId: string): number;
  getChangesForSchedule(scheduleId: string): FlowEventChange[];
  deleteChangesForSchedule(scheduleId: string): Promise<void>;

  // Schedule Operations
  addScheduleToFlow(flowId: string, schedule: Schedule): Promise<void>;
  updateScheduleInFlow(
    flowId: string,
    scheduleIndex: number,
    schedule: Schedule,
  ): Promise<void>;
  removeScheduleFromFlow(flowId: string, scheduleIndex: number): Promise<void>;

  // Flow Event Operations
  selectFlowEvent(flowEvent: FlowEvent | null): void;
  deleteFlowEvent(event: FlowEvent, opts?: ApiCallOptions): Promise<void>;
  payFlowEvent(opts?: ApiCallOptions): Promise<void>;
  resolveFlowEvent(opts?: ApiCallOptions): Promise<void>;
  resolveFlowEventManually(opts?: ApiCallOptions): Promise<void>;
  needsBalanceConfirmation(flowEvent: FlowEvent): boolean;
  saveFlowEventChange(
    event: FlowEvent,
    eventChange: Partial<FlowEventChange>,
    opts?: ApiCallOptions,
  ): Promise<void>;
  batchUpdateFlowEventChanges(changes: Array<FlowEventChange>): Promise<void>;

  deleteChangeForFlowEvent(
    flowId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void>;
  getChangeFromEvent(event: FlowEvent): Promise<FlowEventChange | null>;

  // History Operations
  selectHistoryItem(historyItemId: string | null): void;
  // createHistoryItem(event: FlowEvent, deleted?: boolean): Promise<void>;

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

  recalculateFlowEvents(
    headerType?: PlannerHeaderType,
    forecastMonths?: number,
  ): Promise<void>;
  getCurrentFlowEvents(): GridFlowEvent[];

  getFlowEventsExportData(columns: ColDef[]): Promise<any[]>;

  // Planner Operations
  setHeaderType(headerType: PlannerHeaderType): Promise<void>;
  /** @deprecated Use setForecastYears instead */
  setForecastMonths(months: number): Promise<void>;
  setForecastYears(years: number): Promise<void>;
  reorderFlowEvent(eventId: string, toIndex: number): void;
  reorderFlowEventToDate(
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
