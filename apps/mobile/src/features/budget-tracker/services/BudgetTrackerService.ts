/**
 * BudgetTrackerService - Core service for budget management application
 *
 * Provides centralized management of:
 * - Repository coordination
 * - Observable state management
 * - Error handling
 * - Event calculations
 * - Data transformations
 *
 * Uses singleton pattern with dependency injection for testability.
 */

import {
  firstValueFrom,
  Observable,
  Subscription,
  take,
  filter,
  BehaviorSubject,
} from 'rxjs';

import { User as FirebaseUser } from 'firebase/auth';

import { ColDef } from 'ag-grid-community';

import {
  Budget,
  Account,
  Category,
  Flow,
  FlowEvent,
  FlowEventChange,
  HistoryItem,
  Schedule,
  PlannerHeaderType,
  GridFlowEvent,
  User,
  FlowEventStatus,
  EXPENSE_CATEGORY,
  formatFlowEventStatus,
  INCOME_CATEGORY,
  TRANSFER_CATEGORY,
} from '@my-eb-app/shared/types/budget-tracker';

import type { BudgetPermission } from '@my-eb-app/shared';
import {
  ACCESS_TYPE,
  type BudgetShareResponse,
  type PermissionLevel,
  type PublicBudgetDetails,
} from '@my-eb-app/shared/schemas';
import { UserRepository } from '@/core/features/user-account/repositories/UserRepository';
import { BudgetService } from '@/features/budget-tracker/budgets-mgmt/repositories/BudgetService';
import { AccountService } from '@/features/budget-tracker/accounts-mgmt/repositories/AccountService';
import { CategoryService } from '@/features/budget-tracker/categories-mgmt/repositories/CategoryService';
import { FlowService } from '@/features/budget-tracker/items-mgmt/repositories/FlowService';
import { FlowEventChangeService } from '@/features/budget-tracker/items-mgmt/repositories/FlowEventChangeService';
import { ApiService } from '@/services/api/ApiService';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import {
  HistoryOptions,
  HistoryService,
} from '@/features/budget-tracker/history/repositories/HistoryService';
import { ErrorRepository } from '@/core/features/error-logging/repositories/ErrorRepository';
import { DateUtils, type DateFormatType } from '@my-eb-app/shared';
import { IBudgetTrackerService } from './IBudgetTrackerService';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { EntityHasher } from '@my-eb-app/shared';
import { FlowEventState } from './state/FlowEventState';
import { BudgetPermissionState } from './state/BudgetPermissionState';
import { HeaderTypeState } from './state/HeaderTypeState';
import { ForecastMonthsState } from './state/ForecastMonthsState';
import {
  BudgetEntryBootstrapService,
  CORE_BUDGET_ENTRY_INCLUDES,
  type BudgetBootstrapInclude,
  type BudgetEntryBootstrapData,
} from './BudgetEntryBootstrapService';
import {
  ResolvedHistoryCache,
  FetchResult,
} from '@/features/budget-tracker/history/cache/ResolvedHistoryCache';

export class BudgetTrackerService implements IBudgetTrackerService {
  private static instance: BudgetTrackerService;
  private userId: string | null = null;
  private budgetId: string | null = null;
  private subscriptions: Subscription[] = [];

  // Core state managers (extracted for separation of concerns)
  private flowEventState!: FlowEventState;
  private budgetPermissionState!: BudgetPermissionState;
  private headerTypeState!: HeaderTypeState;
  private forecastMonthsState!: ForecastMonthsState;

  // Cache for resolved history items by year (for chart optimizations)
  private resolvedHistoryCache!: ResolvedHistoryCache;

  // Public observables for header type and forecast years
  public readonly headerType$!: Observable<PlannerHeaderType>;
  /** @deprecated Use forecastYears$ instead */
  public readonly forecastMonths$!: Observable<number>;
  public readonly forecastYears$!: Observable<number>;

  // Guard to prevent concurrent reorder operations
  private isReordering = false;

  // Track operation state to prevent duplicate operations
  private isOperationInProgress = false;

  // Track budget loading state to prevent premature recalculations
  private isLoadingBudget = false;
  private budgetContextReadyId: string | null = null;
  private coreDataBudgetId: string | null = null;
  // Bootstrap slices hydrated for the context-ready budget. Lets a route
  // profile that needs entities but not the planner core (receipts: categories
  // + flows for the Map pickers) verify its slices are loaded without forcing
  // the full selectBudget() recalculation. Reset whenever the budget changes.
  private contextIncludesLoaded = new Set<BudgetBootstrapInclude>();

  // Optimistic resolution tracking - stores full event data for events being resolved
  // Key format: `${itemId}_${schId}_${pos}` to uniquely identify event positions per schedule
  // (falls back to `${itemId}_${pos}` for old entries without schId)
  // Stores full FlowEvent so we can add it back if FlowEventState removes it before history confirms
  private optimisticallyResolvedSubject = new BehaviorSubject<
    Map<string, FlowEvent>
  >(new Map());
  public readonly optimisticallyResolved$ =
    this.optimisticallyResolvedSubject.asObservable();

  // Optimistic undo tracking - stores events being undone to show as scheduled
  // Key format: `${itemId}_${schId}_${pos}` to uniquely identify event positions per schedule
  // Value: The FlowEvent to display as scheduled while undo is processing
  private optimisticallyUnresolvedSubject = new BehaviorSubject<
    Map<string, FlowEvent>
  >(new Map());
  public readonly optimisticallyUnresolved$ =
    this.optimisticallyUnresolvedSubject.asObservable();

  // Public observables
  public readonly user$: Observable<User | null>;
  public readonly budgetCreationUsage$: Observable<{
    used: number;
    limit: number;
  } | null>;
  public readonly budgets$: Observable<Budget[] | null>;
  public readonly selectedBudget$: Observable<Budget | null>;
  public readonly budgetPermission$: Observable<BudgetPermission>;
  public readonly accounts$: Observable<Account[] | null>;
  public readonly selectedAccount$: Observable<Account | null>;
  public readonly categories$: Observable<Category[] | null>;
  public readonly selectedCategory$: Observable<Category | null>;
  public readonly flows$: Observable<Flow[] | null>;
  public readonly selectedFlow$: Observable<Flow | null>;
  // Raw flow events (no headers, no totals, includes resolved)
  public readonly flowEvents$!: Observable<FlowEvent[]>;
  // Non-resolved events (resolved filtered out, totals calculated, no headers)
  public readonly nonResolvedEvents$!: Observable<FlowEvent[]>;
  // Planner events (resolved filtered out + headers) - for PlannerGrid
  public readonly plannerEvents$!: Observable<GridFlowEvent[]>;
  public readonly selectedFlowEvent$!: Observable<FlowEvent | null>;
  public readonly flowEventChanges$: Observable<FlowEventChange[] | null>;
  public readonly selectedHistoryItem$: Observable<HistoryItem | null>;
  public readonly historyRefreshTrigger$: Observable<number>;
  public readonly historyItemsRemoved$: Observable<string[]>;
  public readonly historyItemsAdded$: Observable<HistoryItem[]>;
  public readonly budgetAccessRevoked$: Observable<string>;
  public readonly sseReconnected$: Observable<void>;

  private constructor(
    private readonly userRepository: UserRepository,
    private readonly budgetRepository: BudgetService,
    private readonly accountRepository: AccountService,
    private readonly categoryRepository: CategoryService,
    private readonly flowRepository: FlowService,
    private readonly flowEventChangeRepository: FlowEventChangeService,
    private readonly historyRepository: HistoryService,
    private readonly errorRepository: ErrorRepository,
    private readonly apiService: ApiService,
  ) {
    // Initialize HeaderTypeState (loads from storage automatically)
    this.headerTypeState = new HeaderTypeState();
    this.headerType$ = this.headerTypeState.headerType$;

    // Initialize ForecastMonthsState (loads from storage automatically)
    this.forecastMonthsState = new ForecastMonthsState();
    this.forecastMonths$ = this.forecastMonthsState.forecastMonths$; // deprecated
    this.forecastYears$ = this.forecastMonthsState.forecastYears$;

    // Initialize ResolvedHistoryCache with fetcher callback
    this.resolvedHistoryCache = new ResolvedHistoryCache((year: number) =>
      this.historyRepository.getResolvedItemsForYear(year),
    );

    // Initialize BudgetPermissionState with dependencies
    this.budgetPermissionState = new BudgetPermissionState({
      selectedBudget$: this.budgetRepository.selectedBudget$,
      getBudgetPermission: (budgetId: string) =>
        this.budgetRepository.getBudgetPermission(budgetId),
    });

    // Initialize observable streams
    this.user$ = this.userRepository.user$;
    this.budgetCreationUsage$ = this.budgetRepository.budgetCreationUsage$;
    this.budgets$ = this.budgetRepository.budgets$;
    this.selectedBudget$ = this.budgetRepository.selectedBudget$;
    this.budgetPermission$ = this.budgetPermissionState.permission$;
    this.accounts$ = this.accountRepository.accounts$;
    this.selectedAccount$ = this.accountRepository.selectedAccount$;
    this.categories$ = this.categoryRepository.categories$;
    this.selectedCategory$ = this.categoryRepository.selectedCategory$;
    this.flows$ = this.flowRepository.flows$;
    this.selectedFlow$ = this.flowRepository.selectedFlow$;
    this.flowEventChanges$ = this.flowEventChangeRepository.changes$;
    this.selectedHistoryItem$ = this.historyRepository.selectedHistoryItem$;
    this.historyRefreshTrigger$ = this.apiService.historyRefreshTrigger$;
    this.historyItemsRemoved$ = this.apiService.historyItemsRemoved$;
    this.historyItemsAdded$ = this.apiService.historyItemsAdded$;
    this.budgetAccessRevoked$ = this.apiService.budgetAccessRevoked$;
    this.sseReconnected$ = this.apiService.sseReconnected$;

    // Initialize FlowEventState with dependencies
    this.flowEventState = new FlowEventState({
      selectedBudget$: this.budgetRepository.selectedBudget$,
      accounts$: this.accountRepository.accounts$,
      categories$: this.categoryRepository.categories$,
      flows$: this.flowRepository.flows$,
      changes$: this.flowEventChangeRepository.changes$,
      getBudgetId: () => this.budgetId,
      getHeaderType: () => this.headerTypeState.getCurrentHeaderType(),
      getForecastMonths: () =>
        this.forecastMonthsState.getEffectiveForecastMonths(),
      isLoadingBudget: () => this.isLoadingBudget,
    });
    this.flowEvents$ = this.flowEventState.flowEvents$;
    this.nonResolvedEvents$ = this.flowEventState.nonResolvedEvents$;
    this.plannerEvents$ = this.flowEventState.plannerEvents$;
    this.selectedFlowEvent$ = this.flowEventState.selectedFlowEvent$;

    // Subscribe to budget refresh signals from EntityStateStore
    // This handles SSE reconnection and heartbeat staleness detection.
    // By delegating to refreshCurrentBudget(), we ensure isLoadingBudget flag is set
    // which prevents multiple FlowEventState recalculations during data loading.
    this.subscriptions.push(
      this.apiService.budgetRefreshRequired$.subscribe({
        next: () => {
          this.refreshCurrentBudget();
        },
      }),
    );

    // SSE subscriptions for resolved history cache maintenance
    // historyItemsAdded$ → cache.addItems() (filter to resolved 'R' or deleted 'D' status)
    // Both statuses need caching: resolved for striped pattern, deleted for removal from scheduled events
    this.subscriptions.push(
      this.apiService.historyItemsAdded$.subscribe({
        next: (items) => {
          // Per-event logging only in dev (C-L2)
          if (import.meta.env.DEV) {
            console.info(
              `[SSE] Event received: historyItemsAdded (${items.length} items)`,
            );
          }
          const historyItems = items.filter(
            (item) => item.sts === 'R' || item.sts === 'D',
          );
          if (historyItems.length > 0) {
            this.resolvedHistoryCache.addItems(historyItems);
          }
        },
      }),
    );

    // historyItemsRemoved$ → cache.removeItems() + clear optimistic state
    this.subscriptions.push(
      this.apiService.historyItemsRemoved$.subscribe({
        next: (ids) => {
          if (ids.length > 0) {
            console.info(
              `[SSE] Event received: historyItemsRemoved (${ids.length} ids)`,
            );

            // Find items before removal to get their itemId_pos keys for optimistic state cleanup
            const itemsToRemove = this.resolvedHistoryCache.findItemsByIds(ids);
            const keysToRemove = itemsToRemove.map(
              (item) => `${item.flowId}_${item.pos}`,
            );

            // Clear optimistic resolved state for removed items
            if (
              keysToRemove.length > 0 &&
              this.optimisticallyResolvedSubject.value.size > 0
            ) {
              const currentMap = new Map(
                this.optimisticallyResolvedSubject.value,
              );
              let changed = false;
              for (const key of keysToRemove) {
                if (currentMap.has(key)) {
                  currentMap.delete(key);
                  changed = true;
                }
              }
              if (changed) {
                this.optimisticallyResolvedSubject.next(currentMap);
              }
            }

            // Remove from cache FIRST, before clearing optimistic state
            // This ensures React renders see the updated cache
            this.resolvedHistoryCache.removeItems(ids);

            // NOTE: optimisticUnresolved is NOT cleared here.
            // It's cleared by the flows$ subscription below when schedule.res is updated.
          }
        },
      }),
    );

    // Note: optimisticUnresolved is NOT cleared when flows$ emits.
    // Reason: The SSE clears optimistic synchronously, but the hook's flowEvents
    // state update is async. This creates a race where optimistic is cleared
    // before the scheduled event appears in flowEvents, causing a flash.
    // Instead, the merge logic in useChartDataWithHistory handles it:
    // - If scheduled event exists in flowEvents → use it (optimistic ignored via existingEventKeys check)
    // - If no scheduled event yet → use optimistic
    // Optimistic state is cleared on budget switch (in loadBudgetData).

    // sseReconnected$ → clear cache and optimistic states (ensure consistency after connection loss)
    this.subscriptions.push(
      this.apiService.sseReconnected$.subscribe({
        next: () => {
          console.info(
            '[SSE] Reconnected: clearing cache and optimistic states',
          );
          this.resolvedHistoryCache.clear();
          // Clear optimistic states to ensure consistency - API calls completed during disconnect
          if (this.optimisticallyResolvedSubject.value.size > 0) {
            this.optimisticallyResolvedSubject.next(new Map());
          }
          if (this.optimisticallyUnresolvedSubject.value.size > 0) {
            this.optimisticallyUnresolvedSubject.next(new Map());
          }
        },
      }),
    );

    // Note: Optimistic state is NOT cleared here when historyItemsAdded$ fires.
    // Reason: The SSE clears optimistic synchronously, but the hook's historyItems
    // state update is async. This creates a race where optimistic is cleared
    // before history is available, causing a flash.
    // Instead, the merge logic in useChartDataWithHistory handles it:
    // - If history has the event → use history (optimistic ignored)
    // - If no history yet → use optimistic
    // Optimistic state is cleared on budget switch (in loadBudgetData).

    // flowDeleted$ → clear history cache for that flow
    // (History items are CASCADE deleted in DB when the flow is deleted)
    this.subscriptions.push(
      this.apiService.flowDeleted$.subscribe({
        next: (flowId) => {
          this.resolvedHistoryCache.removeEntriesByFlowId(flowId);
        },
      }),
    );

    // Note: Entity subscriptions for flow event calculation are now handled by FlowEventState
    // Note: Budget permission subscription is now handled by BudgetPermissionState
    // Note: Header type loading from storage is now handled by HeaderTypeState
  }

  /**
   * Generates a hash for a single schedule to detect timing changes that would affect undo safety.
   * Only hashes timing properties, excluding amounts.
   * This allows undo even when amounts or other non-timing properties change.
   *
   * @param schedule - The schedule to hash
   * @returns Promise<string> - The schedule hash value
   */
  private async generateScheduleHash(schedule: Schedule): Promise<string> {
    // Helper to normalize dates to noon UTC ISO string (matches backend format)
    const toNoonUTC = (
      date: Date | string | undefined | null,
    ): Date | undefined | null => {
      if (!date) return date as undefined | null;
      const d = typeof date === 'string' ? new Date(date) : date;
      return new Date(
        Date.UTC(
          d.getUTCFullYear(),
          d.getUTCMonth(),
          d.getUTCDate(),
          12,
          0,
          0,
          0,
        ),
      );
    };

    // Extract only timing properties - must match backend exactly
    // Excludes: id (identifier), amt (amount), res/del (position arrays)
    // IMPORTANT: Dates must be normalized to noon UTC to match backend format
    const timingProps = {
      rep: schedule.rep,
      weekly: schedule.weekly,
      evy: schedule.evy,
      on: toNoonUTC(schedule.on),
      beg: toNoonUTC(schedule.beg),
      end: toNoonUTC(schedule.end),
      hasEnd: schedule.hasEnd,
      dts: schedule.dts,
      dys: schedule.dys,
    };

    // Hash only the timing-critical schedule properties
    const hash = await EntityHasher.hash(timingProps);
    return hash;
  }

  /**
   * Validates if a history item can be safely undone.
   * Checks entity existence and content integrity using per-schedule hash validation.
   */
  async canUndoHistoryItem(historyItem: HistoryItem): Promise<{
    canUndo: boolean;
    reason?: string;
  }> {
    try {
      // Only allow undo for resolved and deleted items
      if (
        historyItem.sts !== FlowEventStatus.Resolved &&
        historyItem.sts !== FlowEventStatus.Deleted
      ) {
        return {
          canUndo: false,
          reason: 'Only resolved and deleted events can be undone.',
        };
      }

      // Check if referenced entities still exist by exact ID
      const [currentItem, currentAccount, currentCategory] = await Promise.all([
        historyItem.flowId
          ? this.flowRepository.getById(historyItem.flowId)
          : null,
        historyItem.actId
          ? this.accountRepository.getById(historyItem.actId)
          : null,
        this.categoryRepository.getById(historyItem.catId),
      ]);

      if (!currentItem) {
        return {
          canUndo: false,
          reason: 'The parent flow no longer exists.',
        };
      }

      if (historyItem.actId && !currentAccount) {
        return {
          canUndo: false,
          reason: 'The original account no longer exists.',
        };
      }

      if (!currentCategory) {
        return {
          canUndo: false,
          reason: 'The original category no longer exists.',
        };
      }

      // For older history items without hashes, we cannot safely validate changes
      if (!historyItem.schHash) {
        return {
          canUndo: false,
          reason: 'This event was created before undo support was introduced.',
        };
      }

      // No schedule reference to validate against. Two causes reach here and
      // the payload cannot tell them apart: the schedule was deleted (the
      // delete trigger nulls history.schedule_id), or the row predates
      // schedule-independent positions. The wording has to cover both, and
      // must not name the internal concept: this string is shown to the user.
      if (!historyItem.schId) {
        return {
          canUndo: false,
          reason: 'The schedule this event came from is no longer available.',
        };
      }

      // Find the specific schedule this history item belongs to
      const currentSchedule = currentItem.sch?.find(
        (s) => s.id === historyItem.schId,
      );
      if (!currentSchedule) {
        return {
          canUndo: false,
          reason: 'The schedule for this event has been deleted.',
        };
      }

      // Check if schedule timing has been modified since resolution
      const currentScheduleHash =
        await this.generateScheduleHash(currentSchedule);

      if (historyItem.schHash !== currentScheduleHash) {
        return {
          canUndo: false,
          reason: `The schedule's timing has been modified since this event was ${historyItem.sts === 'R' ? 'resolved' : 'deleted'}.`,
        };
      }

      return { canUndo: true };
    } catch (error) {
      console.error('[canUndoHistoryItem] Error:', error);
      return {
        canUndo: false,
        reason: 'Undo eligibility could not be checked.',
      };
    }
  }

  public getCurrentUserId = (): string | null => {
    return this.userId;
  };

  /**
   * Gets the history service for direct access
   * Used by charts to query resolved history rows without affecting the history grid
   */
  public getHistoryRepository(): HistoryService {
    return this.historyRepository;
  }

  /** Synchronous access to current optimistic state (for useSyncExternalStore) */
  public getOptimisticallyResolved(): Map<string, FlowEvent> {
    return this.optimisticallyResolvedSubject.value;
  }

  /** Synchronous access to current optimistic undo state (for useSyncExternalStore) */
  public getOptimisticallyUnresolved(): Map<string, FlowEvent> {
    return this.optimisticallyUnresolvedSubject.value;
  }

  /** Clears a specific entry from optimisticallyUnresolved (called when scheduled event appears in flowEvents) */
  public clearOptimisticUndo(eventKey: string): void {
    if (this.optimisticallyUnresolvedSubject.value.has(eventKey)) {
      const currentMap = new Map(this.optimisticallyUnresolvedSubject.value);
      currentMap.delete(eventKey);
      this.optimisticallyUnresolvedSubject.next(currentMap);
    }
  }

  public clearUser(): void {
    this.userId = null;
    this.budgetId = null;
    this.budgetContextReadyId = null;
    this.coreDataBudgetId = null;
    this.contextIncludesLoaded = new Set();
    // Clear all cached data from ApiService
    this.budgetRepository.clearAllData();
    // Clear resolved history cache and budget context
    this.resolvedHistoryCache.clearBudgetContext();
    // Clear optimistic states
    if (this.optimisticallyResolvedSubject.value.size > 0) {
      this.optimisticallyResolvedSubject.next(new Map());
    }
    if (this.optimisticallyUnresolvedSubject.value.size > 0) {
      this.optimisticallyUnresolvedSubject.next(new Map());
    }
  }

  public getCurrentBudgetId = (): string | null => {
    return this.budgetId;
  };

  public hasBudgetContext = (budgetId: string): boolean => {
    return this.budgetContextReadyId === budgetId;
  };

  public hasCoreBudgetData = (budgetId: string): boolean => {
    return this.coreDataBudgetId === budgetId;
  };

  /**
   * True when every bootstrap slice a route profile needs is already hydrated
   * for this budget, either by the full core load or by a prior
   * selectBudgetContext() carrying those includes.
   */
  public hasBudgetProfileData = (
    budgetId: string,
    include: readonly BudgetBootstrapInclude[],
  ): boolean => {
    if (this.hasCoreBudgetData(budgetId)) return true;
    return (
      this.hasBudgetContext(budgetId) &&
      include.every((inc) => this.contextIncludesLoaded.has(inc))
    );
  };

  async ensureUserReady(fbUser: FirebaseUser): Promise<void> {
    try {
      const userId = fbUser.uid;
      this.userId = userId;

      // Initialize user-scoped repositories without loading the budget list.
      this.errorRepository.setUserId(fbUser.uid);
      await this.userRepository.setUser(fbUser);
      await this.accountRepository.setBudgetId(userId, null);
      await this.categoryRepository.setBudgetId(userId, null);
      await this.flowRepository.setBudgetId(userId, null);
      await this.flowEventChangeRepository.setBudgetId(userId, null);
      this.historyRepository.setBudgetId(userId, null);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'ensureUserReady',
        entity: 'Service',
        data: { userId: fbUser.uid },
      });
    }
  }

  async setUser(fbUser: FirebaseUser): Promise<void> {
    try {
      await this.ensureUserReady(fbUser);
      await this.budgetRepository.initialize();

      // DO NOT auto-select any budget - let the user choose
      // Budgets list should load without any selection
      await firstValueFrom(this.budgets$);
      // budgets loaded, but no budget selected
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'initialize',
        entity: 'Service',
        data: { userId: fbUser.uid },
      });
    }
  }

  public async setHeaderType(headerType: PlannerHeaderType): Promise<void> {
    const changed = await this.headerTypeState.setHeaderType(headerType);
    if (changed) {
      await this.recalculateFlowEvents(
        headerType,
        this.forecastMonthsState.getEffectiveForecastMonths(),
      );
    }
  }

  /** @deprecated Use setForecastYears instead */
  public async setForecastMonths(months: number): Promise<void> {
    return this.setForecastYears(months);
  }

  public async setForecastYears(years: number): Promise<void> {
    const changed = await this.forecastMonthsState.setForecastYears(years);
    if (changed) {
      await this.recalculateFlowEvents(
        this.headerTypeState.getCurrentHeaderType(),
        this.forecastMonthsState.getEffectiveForecastMonths(),
      );
    }
  }

  /**
   * Gets singleton instance with injected dependencies
   */
  static getInstance(repositories: {
    userRepository: UserRepository;
    budgetRepository: BudgetService;
    accountRepository: AccountService;
    categoryRepository: CategoryService;
    flowRepository: FlowService;
    flowEventChangeRepository: FlowEventChangeService;
    historyRepository: HistoryService;
    errorRepository: ErrorRepository;
    apiService: ApiService;
  }): BudgetTrackerService {
    if (!BudgetTrackerService.instance) {
      BudgetTrackerService.instance = new BudgetTrackerService(
        repositories.userRepository,
        repositories.budgetRepository,
        repositories.accountRepository,
        repositories.categoryRepository,
        repositories.flowRepository,
        repositories.flowEventChangeRepository,
        repositories.historyRepository,
        repositories.errorRepository,
        repositories.apiService,
      );
    }
    return BudgetTrackerService.instance;
  }

  /**
   * User Operations
   */
  async updateUserProfile(user: User): Promise<void> {
    try {
      if (!this.userId || this.userId !== user.id) {
        throw new Error('User ID not set. Call initialize first.');
      }
      await this.userRepository.updateProfile(user);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateUserProfile',
        entity: 'User',
        data: { userId: user.id },
      });
    }
  }

  /**
   * Budget Operations
   */

  /**
   * Internal method to load all data for a budget.
   * Extracted to avoid duplication between selectBudget() and refreshCurrentBudget().
   * @param budgetId The budget ID to load data for
   * @param preserveExistingEvents When true, keeps existing flow events visible until new data arrives.
   *                               Used when refreshing the same budget to avoid showing "No Items" flash.
   */
  private async loadBudgetData(
    budgetId: string,
    preserveExistingEvents = false,
  ): Promise<void> {
    // Set loading flag to prevent reactive subscriptions from triggering
    // premature recalculations with partial/mismatched data
    this.isLoadingBudget = true;

    // Cancel any in-flight event calculations
    this.flowEventState.cancelCurrentCalculation();

    // Only clear flow events when switching budgets (not when refreshing same budget)
    // This prevents the "No Flow Events Found" flash when returning to an inactive tab
    if (!preserveExistingEvents) {
      this.flowEventState.clearFlowEvents();
      // Clear optimistic state for the old budget
      if (this.optimisticallyResolvedSubject.value.size > 0) {
        this.optimisticallyResolvedSubject.next(new Map());
      }
      if (this.optimisticallyUnresolvedSubject.value.size > 0) {
        this.optimisticallyUnresolvedSubject.next(new Map());
      }
    }

    const bootstrap = await BudgetEntryBootstrapService.load({
      budgetId,
    });
    if (
      bootstrap.accounts === undefined ||
      bootstrap.categories === undefined ||
      bootstrap.flows === undefined ||
      bootstrap.changes === undefined
    ) {
      throw new Error('Full budget bootstrap omitted required planner data.');
    }

    // Capture the entity-emission count before hydration. The store setters
    // (S1/S2) only emit when a slice actually changed, so if this count is
    // unchanged after hydration, none of the recalc inputs (accounts,
    // categories, items, changes) changed (S3).
    const emissionsBefore = this.flowEventState.getEntityEmissionCount();

    this.hydrateSelectedBudgetContext(budgetId, bootstrap);

    // Clear loading flag before recalculation
    this.isLoadingBudget = false;

    // Recalculate flow events unless this was a same-budget refetch that
    // changed nothing (S3). Only skip on the preserveExistingEvents path: the
    // budget-switch path (preserveExistingEvents=false) cleared events above,
    // so it must always recalculate to repopulate them. When nothing emitted,
    // the existing planner events are still valid, so recalculating would just
    // reproduce them and flash the planner for no reason.
    const entitiesUnchanged =
      this.flowEventState.getEntityEmissionCount() === emissionsBefore;
    if (!(preserveExistingEvents && entitiesUnchanged)) {
      await this.flowEventState.recalculateFlowEvents(
        this.headerTypeState.getCurrentHeaderType(),
        this.forecastMonthsState.getEffectiveForecastMonths(),
      );
    }

    // Core readiness includes the calculation, not just entity hydration. A
    // Planner route may render only after this marker is set.
    this.coreDataBudgetId = budgetId;
    this.budgetContextReadyId = budgetId;
    this.contextIncludesLoaded = new Set(CORE_BUDGET_ENTRY_INCLUDES);
  }

  private hydrateSelectedBudgetContext(
    budgetId: string,
    bootstrap: BudgetEntryBootstrapData,
  ): void {
    if (bootstrap.permission) {
      this.budgetPermissionState.hydratePermission(
        budgetId,
        bootstrap.permission,
      );
    }
    this.apiService.hydrateBudgetBootstrap({
      budget: bootstrap.budget,
      accounts: bootstrap.accounts,
      categories: bootstrap.categories,
      items: bootstrap.flows,
      changes: bootstrap.changes,
    });
    this.budgetId = budgetId;
    this.resolvedHistoryCache.setBudgetContext(budgetId);
    this.historyRepository.setBudgetId(this.userId!, budgetId);
  }

  /**
   * Refreshes data for the currently selected budget.
   * Used by useAppLifecycle for multi-tab sync on focus.
   * Unlike selectBudget(), this always fetches fresh data even if already selected.
   * Preserves existing flow events to avoid "No Flow Events Found" flash.
   */
  async refreshCurrentBudget(): Promise<void> {
    if (!this.budgetId || !this.userId) {
      return;
    }

    // Skip if already loading - prevents concurrent refreshes from multiple signals
    // (e.g., SSE reconnection + heartbeat staleness detection triggering simultaneously)
    if (this.isLoadingBudget) {
      return;
    }

    try {
      // Pass preserveExistingEvents=true to keep existing data visible while loading
      await this.loadBudgetData(this.budgetId, true);
    } catch (error) {
      // Clear loading flag on error
      this.isLoadingBudget = false;

      await this.handleError(error as Error, {
        operation: 'refreshCurrentBudget',
        entity: 'Budget',
        data: { budgetId: this.budgetId },
      });
    }
  }

  async selectBudget(budgetId: string): Promise<void> {
    try {
      if (!this.userId) {
        throw new Error('User ID not set.');
      }

      if (this.budgetId !== budgetId) {
        this.budgetContextReadyId = null;
        this.coreDataBudgetId = null;
        this.contextIncludesLoaded = new Set();
      }
      this.budgetId = budgetId;

      await this.loadBudgetData(budgetId, false);
    } catch (error) {
      // Clear loading flag on error
      this.isLoadingBudget = false;

      await this.handleError(error as Error, {
        operation: 'selectBudget',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  async selectBudgetContext(
    budgetId: string,
    include: readonly BudgetBootstrapInclude[] = ['permission'],
  ): Promise<void> {
    try {
      if (!this.userId) {
        throw new Error('User ID not set.');
      }
      if (this.hasBudgetProfileData(budgetId, include)) return;

      if (this.budgetId !== budgetId) {
        this.budgetContextReadyId = null;
        this.coreDataBudgetId = null;
        this.contextIncludesLoaded = new Set();
        this.flowEventState.cancelCurrentCalculation();
        this.flowEventState.clearFlowEvents();
      }

      const bootstrap = await BudgetEntryBootstrapService.load({
        budgetId,
        include: [...include],
      });
      this.hydrateSelectedBudgetContext(budgetId, bootstrap);
      for (const inc of include) this.contextIncludesLoaded.add(inc);
      this.budgetContextReadyId = budgetId;
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'selectBudgetContext',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  /**
   * Preview a budget without loading child data (accounts, categories, items, changes).
   * Sets the selectedBudget observable which triggers theme loading.
   * Use this for row selection in the budgets grid.
   * Full data loading happens via selectBudget() when navigating into the budget.
   */
  async previewBudget(budgetId: string | null): Promise<void> {
    try {
      if (budgetId) {
        await this.budgetRepository.selectBudget(budgetId);
      } else {
        await this.budgetRepository.selectBudget('');
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'previewBudget',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  async saveBudget(
    budget: Budget,
    select: boolean = false,
    opts?: ApiCallOptions,
  ): Promise<Budget | undefined> {
    try {
      // Check for duplicate name (create and update)
      const existingBudgets = await this.getBudgets();
      const duplicateBudget = existingBudgets.find(
        (b) =>
          b.nm.toLowerCase() === budget.nm.toLowerCase() && b.id !== budget.id, // Exclude self if updating
      );
      if (duplicateBudget) {
        throw new Error(
          `A budget named "${budget.nm}" already exists in your list`,
        );
      }

      // Created budget (with its server-assigned id) for creates; undefined
      // for updates.
      return await this.budgetRepository.saveBudget(
        budget,
        undefined,
        select,
        opts,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveBudget',
        entity: 'Budget',
        data: { budgetId: budget.id },
      });
    }
  }

  async loadBudgets(): Promise<void> {
    try {
      await this.budgetRepository.loadBudgets();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'loadBudgets',
        entity: 'Budget',
      });
      throw error;
    }
  }

  async loadBudgetsOrThrow(): Promise<Budget[]> {
    try {
      return await this.budgetRepository.loadBudgetsOrThrow();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'loadBudgets',
        entity: 'Budget',
      });
      throw error;
    }
  }

  /**
   * Reload accounts from the server
   * Use this after budget access level changes to get correctly masked/unmasked names
   */
  async reloadAccounts(): Promise<void> {
    try {
      await this.accountRepository.loadAccounts();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reloadAccounts',
        entity: 'Account',
      });
    }
  }

  /**
   * Reload the selected budget from the server
   * Use this after access level changes so the frontend has the updated access type
   */
  async reloadSelectedBudget(): Promise<void> {
    try {
      const currentBudgetId = this.budgetId;
      if (!currentBudgetId) return;

      // Load fresh budgets from API
      await this.budgetRepository.loadBudgets();

      // Re-select the budget to update selectedBudget$ with fresh data
      await this.budgetRepository.selectBudget(currentBudgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reloadSelectedBudget',
        entity: 'Budget',
      });
    }
  }

  async deleteBudget(budgetId: string, opts?: ApiCallOptions): Promise<void> {
    try {
      await this.budgetRepository.softDelete(budgetId, undefined, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteBudget',
        entity: 'Budget',
        data: { budgetId },
      });
    }
  }

  async leaveBudget(budgetId: string, opts?: ApiCallOptions): Promise<void> {
    try {
      await this.budgetRepository.leaveBudget(budgetId, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'leaveBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async shareBudget(
    budgetId: string,
    email: string,
    permission: PermissionLevel = 'view',
  ): Promise<BudgetShareResponse> {
    try {
      return await this.budgetRepository.shareBudget(
        budgetId,
        email,
        permission,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'shareBudget',
        entity: 'Budget',
        data: { budgetId, email, permission },
      });
      throw error;
    }
  }

  async getBudgetShares(budgetId: string): Promise<BudgetShareResponse[]> {
    try {
      return await this.budgetRepository.getBudgetShares(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'getBudgetShares',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async updateSharePermission(
    budgetId: string,
    userFirebaseUid: string,
    permission: PermissionLevel,
  ): Promise<BudgetShareResponse> {
    try {
      return await this.budgetRepository.updateSharePermission(
        budgetId,
        userFirebaseUid,
        permission,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateSharePermission',
        entity: 'Budget',
        data: { budgetId, userFirebaseUid, permission },
      });
      throw error;
    }
  }

  async revokeShare(budgetId: string, userFirebaseUid: string): Promise<void> {
    try {
      await this.budgetRepository.revokeShare(budgetId, userFirebaseUid);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'revokeShare',
        entity: 'Budget',
        data: { budgetId, userFirebaseUid },
      });
      throw error;
    }
  }

  async makeBudgetPublic(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.makeBudgetPublic(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeBudgetPublic',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async makeBudgetPrivate(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.makeBudgetPrivate(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeBudgetPrivate',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async makeBudgetShared(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.makeBudgetShared(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeBudgetShared',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async getPublicBudget(budgetId: string): Promise<PublicBudgetDetails | null> {
    try {
      return await this.budgetRepository.getPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'getPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      return null;
    }
  }

  async addPublicBudget(budgetId: string): Promise<void> {
    try {
      await this.budgetRepository.addPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async removePublicBudget(
    budgetId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      await this.budgetRepository.removePublicBudget(budgetId, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'removePublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      throw error;
    }
  }

  async hasAddedPublicBudget(budgetId: string): Promise<boolean> {
    try {
      return await this.budgetRepository.hasAddedPublicBudget(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'hasAddedPublicBudget',
        entity: 'Budget',
        data: { budgetId },
      });
      return false;
    }
  }

  async getOwnerCount(budgetId: string): Promise<number> {
    try {
      return await this.budgetRepository.getOwnerCount(budgetId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'getOwnerCount',
        entity: 'Budget',
        data: { budgetId },
      });
      return 1; // Default to 1 on error to avoid showing incorrect warnings
    }
  }

  async reorderBudgets(budgetId: string, newPosition: number): Promise<void> {
    try {
      await this.budgetRepository.changeBudgetSort(budgetId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderBudgets',
        entity: 'Budget',
        data: { budgetId, newPosition },
      });
    }
  }

  /**
   * Account Operations
   */

  selectAccount(accountId: string | null): void {
    this.accountRepository.selectAccount(accountId);
  }

  async saveAccount(
    account: Account,
    select: boolean = false,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('No budget selected.');
      }

      // Get current account to detect type changes
      const existingAccounts = await this.getAccounts(account.bgt);
      const currentAccount = account.id
        ? existingAccounts.find((a) => a.id === account.id)
        : null;

      // Check for duplicate name (create and update)
      // Note: Backend also enforces uniqueness, but this provides immediate feedback
      const duplicateAccount = existingAccounts.find(
        (a) =>
          a.nm.toLowerCase() === account.nm.toLowerCase() &&
          a.id !== account.id, // Exclude self if updating
      );
      if (duplicateAccount) {
        throw new Error(
          `An account named "${account.nm}" already exists in this budget`,
        );
      }

      await this.accountRepository.saveAccount(account, select, opts);

      // On public budgets, type changes affect masked names of OTHER accounts
      // (e.g., "Savings" becomes "Savings 1" when a second savings account appears)
      // Reload all accounts to get consistent masked names
      const selectedBudget = this.budgetRepository.getSelectedBudget();
      const isPublicBudget = selectedBudget?.acc === ACCESS_TYPE.PUBLIC;
      const typeChanged = currentAccount && currentAccount.typ !== account.typ;

      if (isPublicBudget && typeChanged) {
        await this.reloadAccounts();
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveAccount',
        entity: 'Account',
        data: { accountId: account.id },
      });
    }
  }

  async deleteAccount(
    accountId: string,
    replacementAccountId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Backend now handles account replacement in a single transaction with bulk SSE event
      await this.apiService.deleteAccount(
        accountId,
        replacementAccountId,
        opts,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteAccount',
        entity: 'Account',
        data: { accountId, replacementAccountId },
      });
    }
  }

  async reorderAccounts(accountId: string, newPosition: number): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.accountRepository.changeAccountSort(accountId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderAccounts',
        entity: 'Account',
        data: { accountId, newPosition },
      });
    }
  }

  /**
   * Category Operations
   */

  selectCategory(categoryId: string): void {
    this.categoryRepository.selectCategory(categoryId);
  }

  async saveCategory(
    category: Category,
    select: boolean = false,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Check for duplicate name (create and update)
      // Note: Backend also enforces uniqueness, but this provides immediate feedback
      const existingCategories = await this.getCategories(category.bgt);
      const duplicateCategory = existingCategories.find(
        (c) =>
          c.nm.toLowerCase() === category.nm.toLowerCase() &&
          c.id !== category.id, // Exclude self if updating
      );
      if (duplicateCategory) {
        throw new Error(
          `A category named "${category.nm}" already exists in this budget`,
        );
      }

      await this.categoryRepository.saveCategory(
        category,
        undefined,
        select,
        opts,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveCategory',
        entity: 'Category',
        data: { categoryId: category.id },
      });
    }
  }

  async deleteCategory(
    categoryId: string,
    replacementCategoryId?: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Backend handles item reassignment/deletion atomically
      await this.categoryRepository.delete(
        categoryId,
        replacementCategoryId,
        opts,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteCategory',
        entity: 'Category',
        data: { categoryId, replacementCategoryId },
      });
    }
  }

  async reorderCategories(
    categoryId: string,
    newPosition: number,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.categoryRepository.reorder(categoryId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderCategories',
        entity: 'Category',
        data: { categoryId, newPosition },
      });
    }
  }

  async makeTopLevelCategory(categoryId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.categoryRepository.makeTopLevel(categoryId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeTopLevelCategory',
        entity: 'Category',
        data: { categoryId },
      });
    }
  }

  async makeSubcategory(categoryId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      const selectedCategory = this.categoryRepository.getSelectedCategory();
      if (!selectedCategory) {
        throw new Error('No category selected to be parent');
      }
      await this.categoryRepository.makeSubcategory(
        categoryId,
        selectedCategory.id,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'makeSubcategory',
        entity: 'Category',
        data: { categoryId },
      });
    }
  }

  async addSuggestedCategories(): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Implementation depends on your default categories logic
      // Add your default categories here
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addSuggestedCategories',
        entity: 'Category',
      });
    }
  }

  getDefaultCategory(): Category {
    return {
      id: '',
      bgt: this.budgetId || '',
      typ: EXPENSE_CATEGORY,
      nm: 'Uncategorized',
      des: '',
      sort: 0,
      icn: 'folder',
      upd: new Date().toISOString(),
    };
  }

  async getCategoryChildren(categoryId: string): Promise<Category[]> {
    const categories = await firstValueFrom(this.categories$);
    return (categories ?? []).filter((c) => c.par === categoryId);
  }

  /**
   * Updates multiple categories at once to handle reordering and parent changes
   * @param categories Array of categories to update
   */
  async updateCategories(categories: Category[]): Promise<void> {
    try {
      const selectedBudget = await firstValueFrom(this.selectedBudget$);
      if (!selectedBudget) {
        throw new Error('No budget selected');
      }

      // Ensure all categories belong to current budget
      for (const category of categories) {
        if (category.bgt !== selectedBudget.id) {
          throw new Error('Category does not belong to current budget');
        }
      }

      await this.categoryRepository.updateCategories(categories);
    } catch (error) {
      console.error('Error updating categories:', error);
      await this.errorRepository.logError(error as Error, {
        operation: 'updateCategories',
        entity: 'category',
        data: { categories },
      });
      throw error;
    }
  }

  /**
   * Flow Operations
   */

  async selectFlow(flowId: string | null): Promise<void> {
    await this.flowRepository.selectFlow(flowId);
  }

  /**
   * Rejects a save when a DIFFERENT flow in the current budget already uses
   * the name (case-insensitive), using cached flows (no network request).
   * Shared by saveFlow and saveFlowWithScheduleReset so the user-facing
   * message cannot drift between the two save paths; the wording matches
   * FlowEditModal's inline duplicate-name error.
   */
  private async assertFlowNameAvailable(flow: Flow): Promise<void> {
    const existingFlows = (await firstValueFrom(this.flows$)) || [];
    const duplicate = existingFlows.find(
      (f) => f.nm.toLowerCase() === flow.nm.toLowerCase() && f.id !== flow.id, // Exclude the current flow when updating
    );
    if (duplicate) {
      throw new Error(`A flow named "${flow.nm}" already exists`);
    }
  }

  async saveFlow(
    item: Flow,
    select: boolean = false,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      await this.assertFlowNameAvailable(item);

      await this.flowRepository.saveFlow(item, undefined, select, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveFlow',
        entity: 'Flow',
        data: { flowId: item.id },
      });
    }
  }

  async updateFlow(
    flowId: string,
    updates: Partial<Flow>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Direct partial update — bypasses saveItem's duplicate-name check
      // (irrelevant when nm isn't changing) and avoids carrying along Flow
      // fields that may fail UpdateFlowSchema for legacy data
      // (sort: 0, ver: 0, schedules with empty dts/dys arrays, etc.).
      // See docs/production-incidents/2026-05-01-reconciliation-dialog-issues.md issue #1.
      await this.apiService.updateFlow(flowId, updates, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateFlow',
        entity: 'Flow',
        data: { flowId },
      });
    }
  }

  async deleteFlow(flowId: string, opts?: ApiCallOptions): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      // Database CASCADE handles item_event_changes deletion automatically
      await this.flowRepository.delete(flowId, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteFlow',
        entity: 'Flow',
        data: { flowId },
      });
    }
  }

  async clearFlowEventChanges(flowId: string): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.flowEventChangeRepository.deleteChangesForFlow(flowId);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'clearFlowEventChanges',
        entity: 'FlowEventChange',
        data: { flowId },
      });
    }
  }

  async saveFlowWithScheduleReset(
    item: Flow,
    select: boolean = false,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      await this.assertFlowNameAvailable(item);

      // First clear all changes for this item since positions are no longer valid
      await this.flowEventChangeRepository.deleteChangesForFlow(item.id);

      // Then save the flow (this will trigger event recalculation)
      await this.flowRepository.saveFlow(item, undefined, select, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveFlowWithScheduleReset',
        entity: 'Flow',
        data: { flowId: item.id },
      });
    }
  }

  async reorderFlows(flowId: string, newPosition: number): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.flowRepository.reorder(flowId, newPosition);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'reorderFlows',
        entity: 'Flow',
        data: { flowId, newPosition },
      });
    }
  }

  /**
   * Reorders a flow event in the planner view
   * Handles both position changes and date context changes
   *
   * @param eventId ID of the event being reordered
   * @param toIndex New index position in the events array
   * @returns Promise that resolves when the reordering is complete
   */
  async reorderFlowEvent(eventId: string, toIndex: number): Promise<void> {
    // Prevent concurrent reorder operations
    if (this.isReordering) {
      return;
    }

    try {
      this.isReordering = true;

      // Get the current planner events (with headers) to pass to the repository
      // The toIndex is based on the planner grid array which includes headers
      const currentEvents = this.getCurrentPlannerEvents();
      // Call the repository method to handle the reordering logic
      await this.flowEventChangeRepository.reorderFlowEvent(
        eventId,
        toIndex,
        currentEvents,
      );

      // No need to manually refresh events - changes to the repository
      // will trigger updates through the changes$ observable
    } catch (error) {
      // Log but don't re-throw - optimistic update already happened,
      // and re-throwing causes unhandled promise rejections that can break UI
      console.error('Error reordering flow event:', error);
    } finally {
      this.isReordering = false;
    }
  }

  /**
   * Moves a flow event to a specific date.
   * Used by the calendar view for drag-and-drop operations.
   *
   * @param eventId ID of the event being moved (format: 'itemId-position')
   * @param targetDate The date to move the event to
   * @returns Promise that resolves when the move is complete
   */
  async moveFlowEventToDate(eventId: string, targetDate: Date): Promise<void> {
    try {
      // Parse the eventId to get itemId and position
      // Event ID format is 'itemId-position' where itemId may contain hyphens
      const lastHyphenIndex = eventId.lastIndexOf('-');
      if (lastHyphenIndex === -1) {
        throw new Error(`Invalid eventId format: ${eventId}`);
      }

      const itemId = eventId.substring(0, lastHyphenIndex);
      const positionStr = eventId.substring(lastHyphenIndex + 1);
      const position = parseInt(positionStr, 10);

      if (!itemId || isNaN(position)) {
        throw new Error(`Invalid eventId format: ${eventId}`);
      }

      // Find the event in our current events (raw events, no headers)
      const currentEvents = this.getCurrentFlowEvents();
      let flowEvent = currentEvents.find((e) => e.id === eventId);

      if (!flowEvent) {
        // Try to find by item ID and position as fallback
        flowEvent = currentEvents.find(
          (e) => e.item?.id === itemId && e.pos === position,
        );

        if (!flowEvent) {
          throw new Error(`Event with ID ${eventId} not found`);
        }
      }

      // Create or update the change for this event
      await this.saveFlowEventChange(flowEvent, { payOn: targetDate });
    } catch (error) {
      console.error('Error moving flow event to date:', error);
      throw error;
    }
  }

  /**
   * Reorders a flow event to a specific date and position.
   * Used by the calendar view for drag-and-drop operations.
   * Calculates the sort value based on insertAfterEventId.
   *
   * @param eventId ID of the event being moved (format: 'itemId-position')
   * @param targetDate The date to move the event to
   * @param insertAfterEventId The event ID to insert after (null = insert at start)
   * @returns Promise that resolves when the move is complete
   */
  async reorderFlowEventToDate(
    eventId: string,
    targetDate: Date,
    insertAfterEventId: string | null,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      // Use planner events (which reflect the visual order after optimistic update)
      // Don't re-sort by sort value - that would give us the old order before the drag
      const plannerEvents = this.getCurrentPlannerEvents();
      const draggedEvent = plannerEvents.find(
        (e): e is FlowEvent =>
          !('header' in e && e.header === true) && e.id === eventId,
      );

      if (!draggedEvent) {
        console.error('Could not find dragged event:', eventId);
        return;
      }

      // Find all events on the target date in their VISUAL order (from planner events)
      // This preserves the order from the optimistic update
      const allEventsOnTargetDate = plannerEvents.filter(
        (event): event is FlowEvent => {
          if ('header' in event && event.header === true) return false;
          const eventDate = DateUtils.toDateAtNoon(event.payOn);
          return eventDate.getTime() === targetDate.getTime();
        },
      );

      // Remove dragged event from list for calculation
      const eventsExcludingDragged = allEventsOnTargetDate.filter(
        (e) => e.id !== eventId,
      );

      // Helper to get priority
      const getPriority = (type: string) => {
        if (type === INCOME_CATEGORY) return 0;
        if (type === TRANSFER_CATEGORY) return 1;
        return 2;
      };
      const movingPriority = getPriority(draggedEvent.item.category?.typ || '');

      // Filter to find neighbors of the SAME priority group
      const samePriorityEvents = eventsExcludingDragged.filter(
        (e) => getPriority(e.item.category?.typ || '') === movingPriority,
      );

      // Determine insertion logic
      let newSort: number;

      // Find the visual insertion point in the mixed list
      let insertAfterIndexMixed = -1;
      if (insertAfterEventId !== null) {
        insertAfterIndexMixed = eventsExcludingDragged.findIndex(
          (e) => e.id === insertAfterEventId,
        );
      }

      // Map the mixed insertion point to a logical insertion point in the same-priority list

      if (samePriorityEvents.length === 0) {
        // No other events of this type on this date - use 1.0 as default
        newSort = 1.0;
      } else {
        // Find the nearest Same-Priority neighbors

        // 1. Scan BACKWARDS from insertion point to find prevSame
        let prevSame: FlowEvent | undefined;
        if (insertAfterIndexMixed !== -1) {
          for (let i = insertAfterIndexMixed; i >= 0; i--) {
            const event = eventsExcludingDragged[i];
            if (
              getPriority(event.item.category?.typ || '') === movingPriority
            ) {
              prevSame = event;
              break;
            }
          }
        }

        // 2. Scan FORWARDS from insertion point to find nextSame
        let nextSame: FlowEvent | undefined;
        // Start from index + 1 (if index is -1, starts at 0, which is correct)
        for (
          let i = insertAfterIndexMixed + 1;
          i < eventsExcludingDragged.length;
          i++
        ) {
          const event = eventsExcludingDragged[i];
          if (getPriority(event.item.category?.typ || '') === movingPriority) {
            nextSame = event;
            break;
          }
        }

        // Calculate sort based on neighbors
        if (prevSame && nextSame) {
          // Insert between two same-type events
          newSort = (prevSame.sort + nextSame.sort) / 2;
        } else if (prevSame) {
          // Insert after the last same-type event (that we are visually after)
          newSort = prevSame.sort + 1.0;
        } else if (nextSame) {
          // Insert before the first same-type event (that we are visually before)
          newSort = nextSame.sort - 1.0;
        } else {
          // Should be covered by samePriorityEvents.length check, but fallback
          // This happens if we dropped "between" events of OTHER types but there are
          // no same-type events around us? (Impossible if length > 0)
          // Fallback: append to end of group
          const last = samePriorityEvents[samePriorityEvents.length - 1];
          newSort = last.sort + 1.0;
        }
      }

      // Build the change object - same pattern as reorderFlowEvent for consistent optimistic updates
      const existingChange = this.flowEventChangeRepository
        .getCurrentChanges()
        .find(
          (c) => c.schId === draggedEvent.schId && c.pos === draggedEvent.pos,
        );

      const change: FlowEventChange = {
        ...existingChange,
        id:
          existingChange?.id ||
          this.flowEventChangeRepository.generateChangeId(),
        budgetId: draggedEvent.item.bgt,
        itemId: draggedEvent.item.id,
        schId: draggedEvent.schId || '',
        pos: draggedEvent.pos,
        payOn: targetDate,
        sort: newSort,
        upd: new Date().toISOString(),
      };

      // Use bulkUpsertChanges directly for immediate optimistic update (same as grid's reorderFlowEvent)
      await this.flowEventChangeRepository.bulkUpsertChanges([change], opts);
    } catch (error) {
      console.error('Error reordering flow event to date:', error);
      throw error;
    }
  }

  getChangesCountForFlow(flowId: string): number {
    return this.flowEventChangeRepository.getChangeCount(flowId);
  }

  getChangesForSchedule(scheduleId: string): FlowEventChange[] {
    return this.flowEventChangeRepository.getChangesForSchedule(scheduleId);
  }

  async deleteChangesForSchedule(scheduleId: string): Promise<void> {
    await this.flowEventChangeRepository.deleteChangesForSchedule(scheduleId);
  }

  /**
   * Flow Event Operations
   */

  selectFlowEvent(flowEvent: FlowEvent | null): void {
    this.flowEventState.selectFlowEvent(flowEvent);
  }

  /**
   * Optimistically move a flow event to a new date/position.
   * Updates the flowEvents$ BehaviorSubject immediately for instant UI feedback.
   * Used by PlannerCalendar for optimistic updates before calling reorderFlowEventToDate.
   */
  moveFlowEventOptimistic(
    eventId: string,
    targetDate: Date,
    insertAfterEventId: string | null,
  ): void {
    this.flowEventState.moveFlowEventOptimistic(
      eventId,
      targetDate,
      insertAfterEventId,
    );
  }

  async payFlowEvent(opts?: ApiCallOptions): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    const flowEvent = this.flowEventState.getSelectedFlowEvent();

    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (!flowEvent) {
        throw new Error('No flow event selected.');
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      // Toggle between Paid and Scheduled status
      const newStatus =
        flowEvent.sts === FlowEventStatus.Paid
          ? FlowEventStatus.Scheduled
          : FlowEventStatus.Paid;

      await this.saveFlowEventChange(flowEvent, { sts: newStatus }, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'payFlowEvent',
        entity: 'FlowEvent',
        data: { itemId: flowEvent?.item.id, position: flowEvent?.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  /**
   * Updates an account balance directly.
   * Used when tracking transactions on tracked flows.
   */
  async updateAccountBalanceDirectly(
    accountId: string,
    newBalance: number,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      await this.accountRepository.updateBalance(accountId, newBalance);

      // Reload accounts to refresh the UI
      await this.accountRepository.loadAccounts();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateAccountBalanceDirectly',
        entity: 'Account',
        data: { accountId, newBalance },
      });
    }
  }

  /**
   * Gets an FlowEvent from the current flowEvents by itemId and position
   */
  private getFlowEventByIdAndPosition(
    itemId: string,
    position: number,
    schId: string,
  ): FlowEvent | null {
    // getCurrentItemEvents() returns FlowEvent[] (no headers)
    const events = this.flowEventState.getCurrentFlowEvents();

    // Must match item ID, position, AND schedule ID to uniquely identify the event
    // A flow can have multiple schedules with the same position number
    return (
      events.find(
        (event) =>
          event.item?.id === itemId &&
          event.pos === position &&
          event.schId === schId,
      ) ?? null
    );
  }

  /**
   * Resolves a specific flow event by itemId, position, and scheduleId
   * This is the core resolution logic used by both resolveFlowEvent and transaction matching
   */
  async resolveFlowByIdAndPosition(
    flowId: string,
    position: number,
    schId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Get the actual FlowEvent from the planner grid data
      // Must include schId to uniquely identify the event (item can have multiple schedules)
      const flowEvent = this.getFlowEventByIdAndPosition(
        flowId,
        position,
        schId,
      );

      if (!flowEvent) {
        throw new Error(
          `FlowEvent not found for flowId: ${flowId}, position: ${position}`,
        );
      }

      // Check if already resolved (positions are per-schedule)
      const schedule = flowEvent.item.sch?.find(
        (s: Schedule) => s.id === flowEvent.schId,
      );
      if (schedule?.res?.includes(position)) {
        // Already resolved, skip
        return;
      }

      // Validate transfer flows have a destination account
      const isTransferCategory = flowEvent.item.category?.typ === 'T';
      const transferToAccountId = flowEvent.change?.xfr || flowEvent.item.xfr;
      if (isTransferCategory && !transferToAccountId) {
        throw new Error(
          'Cannot resolve transfer flow: No destination account specified. ' +
            'Please edit the flow and select a destination account.',
        );
      }

      // Get the latest change data from in-memory (synchronous, no overhead)
      const latestChange = this.flowEventChangeRepository
        .getCurrentChanges()
        .find((c) => c.itemId === flowEvent.item.id && c.pos === flowEvent.pos);

      // Update the event with latest change data if it exists
      if (latestChange) {
        flowEvent.change = latestChange;
      }

      // Add optimistic resolution BEFORE API call for immediate UI feedback
      // Store full event data so charts can display it even after FlowEventState removes it
      // Key includes schId to distinguish between different schedules with same position
      // (e.g., multiple one-time schedules all with pos=1)
      const eventKey = flowEvent.schId
        ? `${flowId}_${flowEvent.schId}_${position}`
        : `${flowId}_${position}`;

      const currentMap = new Map(this.optimisticallyResolvedSubject.value);
      currentMap.set(eventKey, flowEvent);
      this.optimisticallyResolvedSubject.next(currentMap);

      // Clear from optimisticallyUnresolved if present (e.g., resolve after undo)
      if (this.optimisticallyUnresolvedSubject.value.has(eventKey)) {
        const unresolvedMap = new Map(
          this.optimisticallyUnresolvedSubject.value,
        );
        unresolvedMap.delete(eventKey);
        this.optimisticallyUnresolvedSubject.next(unresolvedMap);
      }

      try {
        // When the event carries transactions, pass their sum so the history
        // record reflects what was actually spent (any flow event can hold
        // transactions now). With zero transactions, leave actualAmount
        // undefined so the backend falls back to the budgeted amount - the
        // manual mark-done case where the planned amount is the intended
        // balance impact (createHistoryEntry uses `amount` both for the
        // history row and for the no-tx balance update).
        let actualAmount: number | undefined;
        const txs = flowEvent.change?.txs;
        if (txs && txs.length > 0) {
          actualAmount = txs.reduce(
            (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
            0,
          );
        }

        // Use atomic endpoint to handle everything in a single ACID transaction:
        // 1. Marks position as resolved
        // 2. Updates account balance
        // 3. Creates history record
        // 4. Deletes change record
        // 5. Publishes SSE event with [item, history, account]
        // SSE historyItemsAdded$ will clear the optimistic state
        await ApiService.getInstance().resolveFlowEventAtomic(
          flowEvent,
          'R',
          actualAmount,
          opts,
        );
      } catch (apiError) {
        // Rollback optimistic update on failure
        const rollbackMap = new Map(this.optimisticallyResolvedSubject.value);
        rollbackMap.delete(eventKey);
        this.optimisticallyResolvedSubject.next(rollbackMap);
        throw apiError;
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'resolveFlowByIdAndPosition',
        entity: 'Flow',
        data: { flowId, position },
      });
      throw error; // Re-throw so caller knows it failed
    }
  }

  /**
   * Whether resolving should first confirm: a flow due over a date range is
   * expected to accumulate transactions, so resolving one of its events with
   * none recorded gets the No Transactions Recorded prompt. A dated bill
   * resolves without ceremony.
   */
  needsBalanceConfirmation(flowEvent: FlowEvent): boolean {
    if (!flowEvent.item.rng) {
      return false; // dated flows resolve without the prompt
    }

    // Check if there's at least one transaction (expenses have negative amounts)
    const hasTransaction = (flowEvent.change?.txs?.length ?? 0) > 0;

    // Prevent resolution only if there are no transactions
    return !hasTransaction;
  }

  // Deprecated - kept for backward compatibility
  async resolveFlowEventManually(opts?: ApiCallOptions): Promise<void> {
    return this.resolveFlowEvent(opts);
  }

  /**
   * Resolves a flow event manually
   * For tracked flows: Only updates balance if transactions meet budget
   * For non-tracked flows: Always updates balance
   * Note: UI prevents resolution of tracked flows with insufficient transactions
   */
  async resolveFlowEvent(opts?: ApiCallOptions): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    const flowEvent = this.flowEventState.getSelectedFlowEvent();

    try {
      if (!flowEvent) {
        return;
      }

      if (!flowEvent.schId) {
        console.error('[resolveFlowEvent] Missing schId on flow event:', {
          itemId: flowEvent.item?.id,
          itemName: flowEvent.item?.nm,
          pos: flowEvent.pos,
        });
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      // For non-tracked flows: always update balance
      // For tracked flows: balance already handled by transactions (safety check prevents update)
      // Use the shared resolution method (must include schId to uniquely identify the event)
      await this.resolveFlowByIdAndPosition(
        flowEvent.item.id,
        flowEvent.pos,
        flowEvent.schId,
        opts,
      );

      // Clear the selected flow event to prevent duplicate operations
      this.flowEventState.clearSelectedFlowEvent();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'resolveFlowEvent',
        entity: 'FlowEvent',
        data: { itemId: flowEvent?.item.id, position: flowEvent?.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  async saveFlowEventChange(
    event: FlowEvent,
    eventChange: Partial<FlowEventChange>,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      if (eventChange.sts === 'R') {
        throw new Error(
          'saveFlowEventChange can not be called to resolve a flow event. Call resolveFlowEvent instead.',
        );
      }

      if (eventChange.sts === FlowEventStatus.Paid && !eventChange.pdOn) {
        eventChange.pdOn = new Date();
      }

      // Get existing change from in-memory (synchronous, no overhead)
      // Changes are keyed by schId + pos (schedule-level positions)
      const existingChange = this.flowEventChangeRepository
        .getCurrentChanges()
        .find((c) => c.schId === event.schId && c.pos === event.pos);

      // Build a new change object preserving existing fields and overlaying new changes
      // Support two patterns:
      // 1. Partial updates (payFlowEvent): preserve all existing fields
      // 2. Explicit deletion: undefined values remove fields
      const updatedChange: FlowEventChange = {
        // Start with existing change to preserve all fields (like txs, amt, etc.)
        ...existingChange,
        // Always include required fields
        id: existingChange?.id || '',
        budgetId: existingChange?.budgetId || event.item.bgt,
        itemId: existingChange?.itemId || event.item.id,
        schId: existingChange?.schId || event.schId || '', // Schedule ID (required for schedule-level positions)
        pos: existingChange?.pos || event.pos,
        // Apply new changes (will override existing fields if present)
        ...eventChange,
        // Update timestamp
        upd: existingChange?.upd || new Date().toISOString(),
      };

      // Remove fields explicitly set to undefined (for field deletion)
      (Object.keys(updatedChange) as Array<keyof FlowEventChange>).forEach(
        (key) => {
          if (
            updatedChange[key] === undefined &&
            key !== 'id' &&
            key !== 'budgetId' &&
            key !== 'itemId' &&
            key !== 'pos'
          ) {
            delete updatedChange[key];
          }
        },
      );

      await this.flowEventChangeRepository.saveChange(updatedChange, opts);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'saveFlowEventChange',
        entity: 'FlowEventChange',
        data: { itemId: event.item.id, position: event.pos },
      });
    }
  }

  async batchUpdateFlowEventChanges(
    changes: Array<FlowEventChange>,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      if (!changes.length) return;

      // Step 1: Get existing changes from in-memory (synchronous, no overhead)
      const allChanges = this.flowEventChangeRepository.getCurrentChanges();

      // Step 2: Prepare all changes with the correct IDs
      const preparedChanges = changes.map((change) => {
        // Find existing change in memory by itemId and position
        const existingChange = allChanges.find(
          (c) => c.itemId === change.itemId && c.pos === change.pos,
        );

        if (existingChange) {
          // Use existing ID if found
          return { ...change, id: existingChange.id };
        } else if (!change.id) {
          // Generate new ID if needed
          return {
            ...change,
            id: this.flowEventChangeRepository.generateChangeId(),
          };
        }

        return change;
      });

      // Step 3: Create a write batch with all operations

      // Add all changes to the batch
      for (const change of preparedChanges) {
        // Use simplified saveChange that won't do lookups in batch mode
        this.flowEventChangeRepository.saveChange(change);
      }

      // Step 4: Commit the batch
      // console.log('Committing batch with prepared changes:', JSON.stringify(preparedChanges, null, 2))
      // console.log('Batch committed successfully')

      // Step 5: Refresh the changes stream
      await this.flowEventChangeRepository.loadChanges();
    } catch (error) {
      console.error('Error in batchUpdateItemEventChanges:', error);
      await this.handleError(error as Error, {
        operation: 'batchUpdateFlowEventChanges',
        entity: 'FlowEventChange',
        data: { changeCount: changes.length },
      });
      throw error;
    }
  }

  async deleteFlowEvent(
    event: FlowEvent,
    opts?: ApiCallOptions,
  ): Promise<void> {
    // Prevent duplicate operations
    if (this.isOperationInProgress) {
      return;
    }

    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // Set operation in progress
      this.isOperationInProgress = true;

      // Get the latest change data from in-memory (synchronous, no overhead)
      const latestChange = this.flowEventChangeRepository
        .getCurrentChanges()
        .find((c) => c.itemId === event.item.id && c.pos === event.pos);

      // Update the event with latest change data if it exists
      if (latestChange) {
        event.change = latestChange;
      }

      // Use atomic endpoint to handle everything in a single ACID transaction:
      // 1. Marks position as deleted
      // 2. Creates history record with status 'D'
      // 3. Deletes change record (if exists)
      // 4. Publishes SSE event with [item, history]
      // Note: Delete operations never affect account balance
      // SSE event will update UI - no optimistic update needed
      await ApiService.getInstance().deleteFlowEventAtomic(event, opts);

      // Clear the selected flow event to prevent duplicate operations
      this.flowEventState.clearSelectedFlowEvent();
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteFlowEvent',
        entity: 'FlowEvent',
        data: { itemId: event.item.id, position: event.pos },
      });
    } finally {
      // Always reset operation state
      this.isOperationInProgress = false;
    }
  }

  async getChangeFromEvent(event: FlowEvent): Promise<FlowEventChange | null> {
    return this.flowEventChangeRepository.getByPosition(
      event.item.id,
      event.pos,
    );
  }

  async deleteChangeForFlowEvent(
    itemId: string,
    position: number,
    opts?: ApiCallOptions,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }
      await this.flowEventChangeRepository.deleteChangeForPosition(
        itemId,
        position,
        opts,
      );
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'deleteChangeForFlowEvent',
        entity: 'FlowEventChange',
        data: { itemId, position },
      });
    }
  }

  /**
   * Scheule Operations
   */

  async addScheduleToFlow(flowId: string, schedule: Schedule): Promise<void> {
    try {
      const item = await this.flowRepository.getById(flowId);
      if (!item) throw new Error('Flow not found');

      item.sch.push(schedule);
      await this.flowRepository.saveFlow(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'addScheduleToFlow',
        entity: 'Schedule',
        data: { flowId },
      });
    }
  }

  async updateScheduleInFlow(
    flowId: string,
    scheduleIndex: number,
    schedule: Schedule,
  ): Promise<void> {
    try {
      const item = await this.flowRepository.getById(flowId);
      if (!item) throw new Error('Flow not found');
      if (scheduleIndex >= item.sch.length)
        throw new Error('Invalid schedule index');

      item.sch[scheduleIndex] = schedule;
      await this.flowRepository.saveFlow(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'updateScheduleInFlow',
        entity: 'Schedule',
        data: { flowId, scheduleIndex },
      });
    }
  }

  async removeScheduleFromFlow(
    flowId: string,
    scheduleIndex: number,
  ): Promise<void> {
    try {
      const item = await this.flowRepository.getById(flowId);
      if (!item) throw new Error('Flow not found');
      if (scheduleIndex >= item.sch.length)
        throw new Error('Invalid schedule index');

      item.sch.splice(scheduleIndex, 1);
      await this.flowRepository.saveFlow(item);
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'removeScheduleFromFlow',
        entity: 'Schedule',
        data: { flowId, scheduleIndex },
      });
    }
  }

  async selectHistoryItem(historyItemId: string): Promise<void> {
    await this.historyRepository.selectHistoryItem(historyItemId);
  }

  // === Resolved History Cache Methods ===

  /**
   * Check if all specified years are cached in the resolved history cache.
   */
  areHistoryYearsCached(years: number[]): boolean {
    return this.resolvedHistoryCache.areYearsCached(years);
  }

  /**
   * Check if any of the specified years are currently being fetched.
   */
  areHistoryYearsFetching(years: number[]): boolean {
    return years.some((year) => this.resolvedHistoryCache.isYearFetching(year));
  }

  /**
   * Ensure the specified years are cached.
   * Fetches any years that are not already cached or being fetched.
   * Waits for any in-flight fetches to complete.
   */
  async ensureHistoryYearsCached(years: number[]): Promise<FetchResult> {
    return this.resolvedHistoryCache.ensureYearsCached(years);
  }

  /**
   * Get cached resolved history items for multiple years, combined into a single array.
   * Only includes items from years that are actually cached.
   */
  getHistoryItemsForYears(years: number[]): HistoryItem[] {
    return this.resolvedHistoryCache.getItemsForYears(years);
  }

  /**
   * Clear the resolved history cache.
   * Use this when the cache data may be stale.
   */
  clearResolvedHistoryCache(): void {
    this.resolvedHistoryCache.clear();
  }

  async getHistoryDateRange(): Promise<{
    earliestDate: Date | null;
    latestDate: Date | null;
  }> {
    return this.historyRepository.getHistoryDateRange();
  }

  /**
   * Undoes a resolved or deleted history item by reversing the actions.
   * Restores any associated change records and uses batched transactions for atomicity.
   */
  async undoHistoryItem(
    historyItem: HistoryItem,
    reverseBalance: boolean = true,
  ): Promise<void> {
    try {
      if (!this.budgetId) {
        throw new Error('Budget ID not set. Select a budget first.');
      }

      // First validate that undo is safe
      const validation = await this.canUndoHistoryItem(historyItem);
      if (!validation.canUndo) {
        throw new Error(`Cannot undo: ${validation.reason}`);
      }

      // Reversing a resolve/delete: drop the refetch-guard entry so a later
      // refetch does not re-apply the position change we are undoing.
      if (historyItem.flowId && historyItem.schId) {
        this.apiService.clearOptimisticPositionOp(
          historyItem.flowId,
          historyItem.schId,
          historyItem.pos,
        );
      }

      // Add optimistic undo BEFORE API call for immediate UI feedback
      // Store the event to display as scheduled while undo is processing
      // Key includes schId to distinguish between different schedules with same position
      const flowIdKey = historyItem.flowId || `orphan_${historyItem.id}`;
      const eventKey = historyItem.schId
        ? `${flowIdKey}_${historyItem.schId}_${historyItem.pos}`
        : `${flowIdKey}_${historyItem.pos}`;
      const resolvedEvent =
        this.optimisticallyResolvedSubject.value.get(eventKey);

      // Create the scheduled event to show during undo
      // Use the event from optimisticallyResolved if available (preserves full event data)
      // CRITICAL: Use the history item's pd (paid date) as payOn so the event stays in the same
      // bar position as the resolved event. Otherwise it would jump to its original scheduled date.
      let scheduledEvent: FlowEvent | null = null;
      if (resolvedEvent) {
        // Transform resolved event back to scheduled, keeping same payOn as history item
        // Use payOn (effective/displayed date), not pd (paid date), for sort stability
        const resolvedPayOn = historyItem.payOn
          ? DateUtils.toDateAtNoon(historyItem.payOn)
          : resolvedEvent.payOn;
        scheduledEvent = {
          ...resolvedEvent,
          payOn: resolvedPayOn,
          sts: FlowEventStatus.Scheduled,
          stsFormatted: 'Scheduled',
          fromHistory: false,
          historyId: undefined,
        };
      } else {
        // Resolved in a previous session - construct scheduled event from history data
        // This prevents the event from disappearing while undo is processing
        // Use payOn (effective/displayed date), not pd (paid date), for sort stability
        const payOn = historyItem.payOn
          ? DateUtils.toDateAtNoon(historyItem.payOn)
          : DateUtils.toDateAtNoon(historyItem.due);
        const dueOn = DateUtils.toDateAtNoon(historyItem.due);

        scheduledEvent = {
          header: false as const,
          id: `${historyItem.flowId}_${historyItem.pos}`,
          index: 0,
          schId: historyItem.schId || '',
          pos: historyItem.pos,
          nm: historyItem.nm,
          displayName: historyItem.nm,
          des: historyItem.des,
          sort: 0,
          amt: historyItem.amt,
          // No transactions are attached to a scheduled-from-history event,
          // so effAmt / remAmt / actAmt collapse to amt and txTotal is 0.
          // The full calculator pass that follows will recompute these.
          effAmt: historyItem.amt,
          remAmt: historyItem.amt,
          actAmt: historyItem.amt,
          txTotal: 0,
          sts: FlowEventStatus.Scheduled,
          stsFormatted: 'Scheduled',
          dueOn,
          payOn,
          adj: Math.round(
            (payOn.getTime() - dueOn.getTime()) / (1000 * 60 * 60 * 24),
          ),
          totals: [],
          item: {
            id: historyItem.flowId,
            nm: historyItem.nm,
            des: historyItem.des,
            cat: historyItem.catId,
            act: historyItem.actId,
            category: {
              id: historyItem.catId,
              nm: historyItem.catNm,
              typ: historyItem.catTyp,
              icn: historyItem.icn,
            },
            account: historyItem.actId
              ? {
                  id: historyItem.actId,
                  nm: historyItem.actNm || 'Unknown Account',
                }
              : undefined,
          },
          schedule: { amt: historyItem.bgtAmt ?? historyItem.amt },
          fromHistory: false,
          historyId: undefined,
        };
      }

      // Store the scheduled event in optimisticallyUnresolved
      if (scheduledEvent) {
        const currentMap = new Map(this.optimisticallyUnresolvedSubject.value);
        currentMap.set(eventKey, scheduledEvent);
        this.optimisticallyUnresolvedSubject.next(currentMap);
      }

      // Also remove from optimisticallyResolved to prevent double-counting
      if (resolvedEvent) {
        const resolvedMap = new Map(this.optimisticallyResolvedSubject.value);
        resolvedMap.delete(eventKey);
        this.optimisticallyResolvedSubject.next(resolvedMap);
      }

      try {
        // Call backend API to handle the undo
        // This will:
        // - Remove from item_resolved_positions or item_deleted_positions tables
        // - Update account balance if reverseBalance is true
        // - Restore the change record if it exists
        // - Delete the history entry
        // - Update item's res/del arrays in the database
        await this.apiService.undoHistoryEntry(historyItem.id, reverseBalance);

        // SSE historyItemsRemoved$ will clear the optimistic state
        // The API service reloads items and changes, so we just need to trigger
        // event recalculation by reloading the planner grid data
        // This ensures FlowEventCalculator recalculates all events with the updated data
      } catch (apiError) {
        // Rollback optimistic update on failure
        const rollbackMap = new Map(this.optimisticallyUnresolvedSubject.value);
        rollbackMap.delete(eventKey);
        this.optimisticallyUnresolvedSubject.next(rollbackMap);
        throw apiError;
      }
    } catch (error) {
      await this.handleError(error as Error, {
        operation: 'undoHistoryItem',
        entity: 'HistoryItem',
        data: { historyItemId: historyItem.id, itemId: historyItem.flowId },
      });
      throw error;
    }
  }

  async getHistoryItemsWithCursor(
    searchText: string,
    options?: HistoryOptions,
  ): Promise<any> {
    if (!this.historyRepository) {
      throw new Error('History repository not initialized');
    }

    // Add throttling to prevent too many requests
    // This helps avoid rapid subsequent requests that might cause flickering
    const now = Date.now();
    if (
      this.lastHistoryRequestTime &&
      now - this.lastHistoryRequestTime < 100
    ) {
      // Throttle requests that come too quickly
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.lastHistoryRequestTime = Date.now();

    try {
      // Make the request to the repository
      // Pass the full status array to the repository
      const statusFilter = options?.status;

      const result = await this.historyRepository.getHistoryItemsWithCursor(
        searchText,
        options?.lastDoc ?? null,
        options?.limit ?? 50,
        statusFilter,
      );

      // For debugging purposes
      // console.log(
      //   `Service received ${result.items.length} items, hasMore: ${result.hasMoreRows}`,
      // );

      // Ensure we're always setting the correct hasMoreRows value
      // This is crucial for the grid to know when to stop requesting data
      const fixedResult = {
        ...result,
        // Force hasMoreRows to false if we got fewer items than requested
        hasMoreRows:
          result.items.length >= (options?.limit ?? 50) && result.hasMoreRows,
      };

      return fixedResult;
    } catch (error) {
      console.error('Error fetching history items with cursor:', error);
      throw error;
    }
  }

  // Add this property to the class
  private lastHistoryRequestTime: number | null = null;

  /**
   * Utility Operations
   */
  // Promise<never>: this always rethrows, so callers' control flow ends here
  // (a method can `await this.handleError(...)` as its catch block's last
  // statement and still satisfy its declared return type).
  private async handleError(
    error: Error,

    context: { operation: string; entity: string; data?: any },
  ): Promise<never> {
    console.error(`Error in ${context.operation}:`, error);

    if (this.userId) {
      await this.errorRepository.logError(error, context);
    }

    throw error;
  }

  /**
   * Recalculates all flow events based on current data state.
   * Delegates to FlowEventState which handles all calculation logic.
   */
  public recalculateFlowEvents(
    headerType: PlannerHeaderType = PlannerHeaderType.PayPeriod,
    forecastMonths: number = 12,
  ): Promise<void> {
    return this.flowEventState.recalculateFlowEvents(
      headerType,
      forecastMonths,
    );
  }

  // Returns raw flow events (no headers, includes resolved) - for general lookups
  getCurrentFlowEvents(): FlowEvent[] {
    return this.flowEventState.getCurrentFlowEvents();
  }

  // Returns planner events (resolved filtered out + headers) - for PlannerGrid/export
  getCurrentPlannerEvents(): GridFlowEvent[] {
    return this.flowEventState.getCurrentPlannerEvents();
  }

  /**
   * Export Operations
   */

  /**
   * `dateFormat` is a parameter, not a hook: this is a service, so the caller
   * reads the user's Date Format setting from `useDateFormatContext()` and
   * passes it down. Omitting it falls back to `formatDate`'s 'medium' default,
   * which is the behaviour that made the setting look ignored (D-014).
   */
  async getFlowEventsExportData(
    columns: ColDef[],
    dateFormat?: DateFormatType,
  ): Promise<any[]> {
    // Use raw events for export data (no headers to filter)
    const events = this.flowEventState.getCurrentFlowEvents();
    const accounts = await firstValueFrom(this.accounts$);
    const selectedBudget = await firstValueFrom(this.selectedBudget$);

    return events.map((flowEvent) => {
      const row: Record<string, any> = {};
      for (const col of columns) {
        if (!col.headerName || !col.field) continue;

        const name = col.headerName;

        switch (col.field) {
          case 'amt':
            row[name] =
              flowEvent.item.category.typ === EXPENSE_CATEGORY
                ? -flowEvent.effAmt
                : flowEvent.effAmt;
            break;
          case 'dueOn':
            row[name] = DateUtils.formatDate(flowEvent.dueOn, dateFormat);
            break;
          case 'payOn':
            row[name] = DateUtils.formatDate(flowEvent.payOn, dateFormat);
            break;
          case 'sts':
            row[name] = flowEvent.sts === formatFlowEventStatus(flowEvent.sts);
            break;
          case 'totals':
            accounts?.forEach((account, i) => {
              row[account.nm] = NumberUtils.formatCurrency(
                flowEvent.totals[i].bal,
                selectedBudget?.cur ?? 'USD',
              );
            });
            break;
          default:
            row[name] = flowEvent[col.field as keyof typeof flowEvent];
        }
      }
      return row;
    });
  }

  /**
   * Cleanup Operations
   */
  public dispose(): void {
    this.userId = null;
    this.budgetId = null;
    this.subscriptions.forEach((sub) => sub.unsubscribe());
    this.headerTypeState.dispose();
    this.flowEventState.dispose();
    this.budgetPermissionState.dispose();

    // Dispose repositories
    this.userRepository.dispose();
    this.budgetRepository.dispose();
    this.accountRepository.dispose();
    this.categoryRepository.dispose();
    this.flowRepository.dispose();
    this.flowEventChangeRepository.dispose();
    this.historyRepository.dispose();
    this.errorRepository.dispose();
  }

  // Helper methods for backup/restore UI components
  // These methods provide read-only access to data for BackupModal and RestoreModal

  async getBudgets(): Promise<Budget[]> {
    const budgets = await firstValueFrom(
      this.budgets$.pipe(
        filter((budgets) => budgets !== null),
        take(1),
      ),
    );
    return budgets || [];
  }

  async getSelectedBudget(): Promise<Budget | null> {
    const budget = await firstValueFrom(this.selectedBudget$.pipe(take(1)));
    return budget || null;
  }

  /**
   * Fetch accounts for a specific budget directly from API.
   * Does NOT switch the currently selected budget.
   */
  async getAccounts(budgetId: string): Promise<Account[]> {
    const response = await ApiService.getInstance().request<{
      accounts: Account[];
    }>('GET', `/api/budgets/${budgetId}/accounts`);
    return response.accounts;
  }

  /**
   * Fetch categories for a specific budget directly from API.
   * Does NOT switch the currently selected budget.
   */
  async getCategories(budgetId: string): Promise<Category[]> {
    const response = await ApiService.getInstance().request<{
      categories: Category[];
    }>('GET', `/api/budgets/${budgetId}/categories`);
    return response.categories;
  }

  /**
   * Fetch flows for a specific budget directly from API.
   * Does NOT switch the currently selected budget.
   */
  async getFlows(budgetId: string): Promise<Flow[]> {
    const response = await ApiService.getInstance().request<{ flows: Flow[] }>(
      'GET',
      `/api/budgets/${budgetId}/flows`,
    );
    return response.flows;
  }
}
