/**
 * EntityStateStore - Reactive state container for all API entity data.
 *
 * Owns all BehaviorSubjects, provides getters/setters, and handles
 * optimistic update tracking.
 *
 * No SSE knowledge. Does not import dataSyncSSE. State changes arrive
 * through public methods called by SSE handlers.
 */

import { BehaviorSubject, Subject } from 'rxjs';
import type {
  Budget,
  Account,
  Category,
  Flow,
  FlowEventChange,
  HistoryItem,
} from '@my-eb-app/shared/types/budget-tracker';
import type { IconGenerationProgressEvent } from '../DataSyncSSEService';
import {
  normalizeFlowDates,
  normalizeChangeDates,
  normalizeHistoryDates,
} from './dateNormalizers';
import { deepEqual, reconcileById } from './entityReconcile';

/**
 * Supported entity types for optimistic updates.
 * 'flow' / 'flow-event' match the SSE wire strings (renamed in slice 5.2).
 */
export type OptimisticEntityType =
  | 'budget'
  | 'account'
  | 'category'
  | 'flow'
  | 'flow-event';

/**
 * Pending optimistic update metadata
 */
export interface PendingOptimistic {
  entityType: OptimisticEntityType;
  operation: 'create' | 'update' | 'delete';
  tempId?: string; // For creates - temporary ID to replace with real ID
  entityId?: string; // For updates/deletes - real entity ID
  previousState?: unknown; // For updates - state before optimistic change
  rollback: () => void; // Function to restore previous state
  timestamp: number; // When the optimistic update was applied
}

/**
 * Interface for entity loading operations.
 * ApiService implements this to allow SSE handlers to trigger data refresh.
 */
export interface EntityLoader {
  loadBudgets(): Promise<void>;
  loadAccounts(): Promise<void>;
  loadCategories(): Promise<void>;
  loadFlows(): Promise<void>;
  loadChanges(): Promise<void>;
}

interface OptimisticPositionOp {
  itemId: string;
  schId: string;
  pos: number;
  type: 'res' | 'del';
  appliedAt: number;
}

export class EntityStateStore {
  private static instance: EntityStateStore;

  // Short-TTL registry of optimistic resolve/delete position changes, so a
  // refetch (bootstrap / reconnect / loadFlows) that lands with a pre-commit
  // server snapshot cannot resurrect a just-deleted or -resolved event - the
  // "delete an event and it comes back" bug (2026-06-20). See
  // hydrateServerFlows(). Entries clear when the server reflects them, on
  // rollback, on undo, or after the TTL (server is then the source of truth).
  private static readonly OPTIMISTIC_POSITION_TTL_MS = 15_000;
  private optimisticPositionOps = new Map<string, OptimisticPositionOp>();

  // Entity loader for SSE reconnection/refresh callbacks
  private entityLoader: EntityLoader | null = null;

  // ============= BEHAVIOR SUBJECTS =============

  private budgetCreationUsageSubject = new BehaviorSubject<{
    used: number;
    limit: number;
  } | null>(null);
  private budgetsSubject = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudgetSubject = new BehaviorSubject<Budget | null>(null);
  private accountsSubject = new BehaviorSubject<Account[] | null>(null);
  private selectedAccountSubject = new BehaviorSubject<Account | null>(null);
  private categoriesSubject = new BehaviorSubject<Category[] | null>(null);
  private selectedCategorySubject = new BehaviorSubject<Category | null>(null);
  private flowsSubject = new BehaviorSubject<Flow[] | null>(null);
  private selectedFlowSubject = new BehaviorSubject<Flow | null>(null);
  private changesSubject = new BehaviorSubject<FlowEventChange[] | null>(null);
  private selectedHistoryItemSubject = new BehaviorSubject<HistoryItem | null>(
    null,
  );
  private historyRefreshTriggerSubject = new BehaviorSubject<number>(0);
  private historyItemsRemovedSubject = new Subject<string[]>();
  private historyItemsAddedSubject = new Subject<HistoryItem[]>();
  private aiQuotaRefreshSubject = new Subject<void>();
  private iconGenerationProgressSubject =
    new Subject<IconGenerationProgressEvent>();
  private budgetAccessRevokedSubject = new Subject<string>();
  private budgetRefreshRequiredSubject = new Subject<void>();
  private sseReconnectedSubject = new Subject<void>();
  private itemDeletedSubject = new Subject<string>();

  // ============= PUBLIC OBSERVABLES =============

  public readonly budgetCreationUsage$ =
    this.budgetCreationUsageSubject.asObservable();
  public readonly budgets$ = this.budgetsSubject.asObservable();
  public readonly selectedBudget$ = this.selectedBudgetSubject.asObservable();
  public readonly accounts$ = this.accountsSubject.asObservable();
  public readonly selectedAccount$ = this.selectedAccountSubject.asObservable();
  public readonly categories$ = this.categoriesSubject.asObservable();
  public readonly selectedCategory$ =
    this.selectedCategorySubject.asObservable();
  public readonly flows$ = this.flowsSubject.asObservable();
  public readonly selectedFlow$ = this.selectedFlowSubject.asObservable();
  public readonly changes$ = this.changesSubject.asObservable();
  public readonly selectedHistoryItem$ =
    this.selectedHistoryItemSubject.asObservable();
  public readonly historyRefreshTrigger$ =
    this.historyRefreshTriggerSubject.asObservable();
  public readonly historyItemsRemoved$ =
    this.historyItemsRemovedSubject.asObservable();
  public readonly historyItemsAdded$ =
    this.historyItemsAddedSubject.asObservable();
  public readonly aiQuotaRefresh$ = this.aiQuotaRefreshSubject.asObservable();
  public readonly iconGenerationProgress$ =
    this.iconGenerationProgressSubject.asObservable();
  public readonly budgetAccessRevoked$ =
    this.budgetAccessRevokedSubject.asObservable();
  public readonly budgetRefreshRequired$ =
    this.budgetRefreshRequiredSubject.asObservable();
  /** Emits on ANY SSE reconnection - used by ResolvedHistoryCache to clear cache */
  public readonly sseReconnected$ = this.sseReconnectedSubject.asObservable();
  /** Emits item ID when an item is deleted - used to clear history cache for that item */
  public readonly itemDeleted$ = this.itemDeletedSubject.asObservable();

  // ============= OPTIMISTIC UPDATE TRACKING =============

  private pendingOptimistic = new Map<string, PendingOptimistic>();

  // ============= SAFETY GUARDS =============

  private _budgetId: string | null = null;
  private _lastEventTimestamp = 0;
  lastHeartbeatTime = 0;

  // ============= CONSTRUCTOR =============

  protected constructor() {}

  static getInstance(): EntityStateStore {
    if (!EntityStateStore.instance) {
      EntityStateStore.instance = new EntityStateStore();
    }
    return EntityStateStore.instance;
  }

  // ============= ENTITY LOADER =============

  setEntityLoader(loader: EntityLoader): void {
    this.entityLoader = loader;
  }

  getEntityLoader(): EntityLoader | null {
    return this.entityLoader;
  }

  // ============= BUDGET ID MANAGEMENT =============

  get budgetId(): string | null {
    return this._budgetId;
  }

  set budgetId(value: string | null) {
    if (value !== this._budgetId && this.pendingOptimistic.size > 0) {
      for (const [, pending] of this.pendingOptimistic) {
        try {
          pending.rollback();
        } catch {
          /* already cleaned */
        }
      }
      this.pendingOptimistic.clear();
    }
    this._budgetId = value;
    this._lastEventTimestamp = 0;
    this.lastHeartbeatTime = 0;
  }

  // ============= EVENT TIMESTAMP MANAGEMENT =============

  get lastEventTimestamp(): number {
    return this._lastEventTimestamp;
  }

  set lastEventTimestamp(value: number) {
    this._lastEventTimestamp = value;
  }

  // ============= SYNCHRONOUS GETTERS =============

  public get currentChanges(): FlowEventChange[] {
    return this.changesSubject.value || [];
  }

  /** Raw nullable value — SSE handlers use this to skip when changes not loaded. */
  public get rawChanges(): FlowEventChange[] | null {
    return this.changesSubject.value;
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

  public get currentFlows(): Flow[] | null {
    return this.flowsSubject.value;
  }

  public get currentSelectedFlow(): Flow | null {
    return this.selectedFlowSubject.value;
  }

  public get currentSelectedHistoryItem(): HistoryItem | null {
    return this.selectedHistoryItemSubject.value;
  }

  // ============= STATE SETTERS =============

  setBudgetCreationUsage(usage: { used: number; limit: number } | null): void {
    this.budgetCreationUsageSubject.next(usage);
  }

  public get currentBudgetCreationUsage(): {
    used: number;
    limit: number;
  } | null {
    return this.budgetCreationUsageSubject.value;
  }

  setBudgets(budgets: Budget[] | null): void {
    this.budgetsSubject.next(budgets);
  }

  setSelectedBudget(budget: Budget | null): void {
    this.selectedBudgetSubject.next(budget);
  }

  setAccounts(accounts: Account[] | null): void {
    // Reconcile against the stored slice (S1/S2): skip the emit when nothing
    // changed, and when something did, reuse the existing object reference for
    // every unchanged row so only changed rows re-render. Otherwise every
    // reconnect refetch re-renders (and repaints) everything.
    const reconciled = reconcileById(this.accountsSubject.value, accounts);
    if (reconciled === this.accountsSubject.value) return;
    this.accountsSubject.next(reconciled);
  }

  setSelectedAccount(account: Account | null): void {
    this.selectedAccountSubject.next(account);
  }

  /**
   * Single-entity upsert of authoritative account data: an HTTP response body
   * or a 409's `currentData`. A stored account is replaced only when the
   * incoming `ver` is STRICTLY newer, so a late response can never regress a
   * newer version an SSE event already applied, and a response without a
   * version (nothing to prove it is newer) is ignored. Unknown ids are never
   * added: a response reports on accounts this list already holds.
   */
  upsertAccountsIfNewer(incoming: readonly Account[]): void {
    const current = this.currentAccounts;
    if (!current || incoming.length === 0) return;

    const byId = new Map(incoming.map((a) => [a.id, a]));
    const isNewer = (next: Account | undefined, local: Account) =>
      next?.ver !== undefined &&
      (local.ver === undefined || next.ver > local.ver);

    let changed = false;
    const updated = current.map((local) => {
      const next = byId.get(local.id);
      if (!next || !isNewer(next, local)) return local;
      changed = true;
      return next;
    });
    if (!changed) return;
    this.setAccounts(updated);

    const selected = this.currentSelectedAccount;
    if (selected && isNewer(byId.get(selected.id), selected)) {
      this.setSelectedAccount(byId.get(selected.id)!);
    }
  }

  /**
   * Undo optimistic account edits after a failed request. Each original goes
   * back ONLY where the stored entry still holds this mutation's optimistic
   * content; anything else there (an SSE event, an HTTP response, another
   * mutation) is newer than the snapshot, and restoring the snapshot would
   * revert it. Accounts the mutation did not touch are never rewritten, which
   * a whole-array snapshot restore used to do.
   */
  rollbackOptimisticAccounts(
    optimistic: readonly Account[],
    originals: readonly Account[],
  ): void {
    const current = this.currentAccounts;
    if (!current) return;

    const restore = new Map<string, Account>();
    for (const written of optimistic) {
      const original = originals.find((a) => a.id === written.id);
      const stored = current.find((a) => a.id === written.id);
      if (original && stored && deepEqual(stored, written)) {
        restore.set(written.id, original);
      }
    }
    if (restore.size === 0) return;

    this.setAccounts(current.map((a) => restore.get(a.id) ?? a));
    const selected = this.currentSelectedAccount;
    if (selected && restore.has(selected.id)) {
      const written = optimistic.find((a) => a.id === selected.id);
      if (deepEqual(selected, written)) {
        this.setSelectedAccount(restore.get(selected.id)!);
      }
    }
  }

  setCategories(categories: Category[] | null): void {
    const reconciled = reconcileById(this.categoriesSubject.value, categories);
    if (reconciled === this.categoriesSubject.value) return;
    this.categoriesSubject.next(reconciled);
  }

  setSelectedCategory(category: Category | null): void {
    this.selectedCategorySubject.next(category);
  }

  setFlows(flows: Flow[] | null): void {
    const normalized = flows ? flows.map(normalizeFlowDates) : null;
    // Reconcile the NORMALIZED value against the stored (also normalized) one,
    // so an identical refetch is a no-op and a partial change keeps unchanged
    // flows' references. hydrateServerFlows funnels through here, so this
    // covers the reconnect/bootstrap refetch path too (S1/S2).
    const reconciled = reconcileById(this.flowsSubject.value, normalized);
    if (reconciled === this.flowsSubject.value) return;
    this.flowsSubject.next(reconciled);
  }

  private optimisticPositionKey(
    itemId: string,
    schId: string,
    pos: number,
    type: 'res' | 'del',
  ): string {
    return `${itemId}:${schId}:${pos}:${type}`;
  }

  /**
   * Record that a resolve ('res') or delete ('del') of a scheduled event was
   * applied optimistically, so a stale refetch cannot revert it. Called by the
   * atomic resolve/delete optimistic update.
   */
  registerOptimisticPositionOp(
    itemId: string,
    schId: string,
    pos: number,
    type: 'res' | 'del',
  ): void {
    this.optimisticPositionOps.set(
      this.optimisticPositionKey(itemId, schId, pos, type),
      { itemId, schId, pos, type, appliedAt: Date.now() },
    );
  }

  /**
   * Stop protecting a position (both res and del). Called on optimistic rollback
   * (the mutation failed) and on undo (the resolve/delete is being reversed, so
   * a refetch must NOT re-apply it).
   */
  clearOptimisticPositionOp(itemId: string, schId: string, pos: number): void {
    this.optimisticPositionOps.delete(
      this.optimisticPositionKey(itemId, schId, pos, 'res'),
    );
    this.optimisticPositionOps.delete(
      this.optimisticPositionKey(itemId, schId, pos, 'del'),
    );
  }

  /**
   * Apply a server snapshot of flows from a refetch (bootstrap / reconnect /
   * loadFlows) while preserving optimistic resolve/delete position changes the
   * server has not caught up to yet.
   *
   * Why: a refetch can resolve with a snapshot taken BEFORE a just-committed
   * optimistic delete (e.g. an in-flight login bootstrap, or the SSE-reconnect
   * refresh). Raw setFlows(serverFlows) would then resurrect the event in the
   * planner. Here we re-apply any still-pending op the snapshot is missing,
   * confirm-and-clear ops the server already reflects, and drop ops past the
   * TTL so the server is authoritative in steady state.
   */
  hydrateServerFlows(flows: Flow[] | null): void {
    if (!flows || this.optimisticPositionOps.size === 0) {
      this.setFlows(flows);
      return;
    }

    const now = Date.now();
    const opsByItem = new Map<string, OptimisticPositionOp[]>();
    const resolvedKeys: string[] = [];

    for (const [key, op] of this.optimisticPositionOps) {
      if (now - op.appliedAt > EntityStateStore.OPTIMISTIC_POSITION_TTL_MS) {
        resolvedKeys.push(key);
        continue;
      }
      const list = opsByItem.get(op.itemId) ?? [];
      list.push(op);
      opsByItem.set(op.itemId, list);
    }

    const reconciled = flows.map((item) => {
      const ops = opsByItem.get(item.id);
      if (!ops || ops.length === 0) return item;

      let schedules = item.sch;
      let changed = false;
      for (const op of ops) {
        const schedule = schedules?.find((s) => s.id === op.schId);
        if (!schedule) continue;
        const positions = schedule[op.type] ?? [];
        if (positions.includes(op.pos)) {
          // Server already reflects this op -> confirmed, stop protecting it.
          resolvedKeys.push(
            this.optimisticPositionKey(op.itemId, op.schId, op.pos, op.type),
          );
        } else {
          // Snapshot predates the op -> re-apply so the refetch can't resurrect.
          schedules = (schedules ?? []).map((s) =>
            s.id === op.schId
              ? { ...s, [op.type]: [...(s[op.type] ?? []), op.pos] }
              : s,
          );
          changed = true;
        }
      }
      return changed ? { ...item, sch: schedules } : item;
    });

    for (const key of resolvedKeys) {
      this.optimisticPositionOps.delete(key);
    }

    this.setFlows(reconciled);
  }

  setSelectedFlow(item: Flow | null): void {
    const normalized = item ? normalizeFlowDates(item) : null;
    this.selectedFlowSubject.next(normalized);
  }

  setChanges(changes: FlowEventChange[] | null): void {
    const normalized = changes ? changes.map(normalizeChangeDates) : null;
    const reconciled = reconcileById(this.changesSubject.value, normalized);
    if (reconciled === this.changesSubject.value) return;
    this.changesSubject.next(reconciled);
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

  // ============= SSE SIGNAL EMITTERS =============

  emitBudgetAccessRevoked(budgetId: string): void {
    this.budgetAccessRevokedSubject.next(budgetId);
  }

  emitBudgetRefreshRequired(): void {
    this.budgetRefreshRequiredSubject.next();
  }

  emitSSEReconnected(): void {
    this.sseReconnectedSubject.next();
  }

  emitFlowDeleted(itemId: string): void {
    this.itemDeletedSubject.next(itemId);
  }

  emitIconGenerationProgress(event: IconGenerationProgressEvent): void {
    this.iconGenerationProgressSubject.next(event);
  }

  // ============= OPTIMISTIC UPDATE METHODS =============

  trackOptimistic(
    correlationId: string,
    pending: Omit<PendingOptimistic, 'timestamp'>,
  ): void {
    this.pendingOptimistic.set(correlationId, {
      ...pending,
      timestamp: Date.now(),
    });
    console.debug(
      `[Optimistic] Tracking ${pending.operation} for ${pending.entityType}:${pending.tempId || pending.entityId} (${correlationId})`,
    );
  }

  confirmOptimistic(correlationId: string, realData: unknown): boolean {
    const pending = this.pendingOptimistic.get(correlationId);
    if (!pending) {
      return false;
    }

    const duration = Date.now() - pending.timestamp;
    console.debug(
      `[Optimistic] Confirmed ${pending.operation} for ${pending.entityType}:${pending.tempId || pending.entityId} (${correlationId}, ${duration}ms)`,
    );

    if (pending.operation === 'create' && pending.tempId) {
      this.replaceOptimisticEntity(
        pending.entityType,
        pending.tempId,
        realData,
      );
    }

    this.pendingOptimistic.delete(correlationId);
    return true;
  }

  rollbackOptimistic(correlationId: string): void {
    const pending = this.pendingOptimistic.get(correlationId);
    if (!pending) {
      return;
    }

    console.debug(
      `[Optimistic] Rolling back ${pending.operation} for ${pending.entityType}:${pending.tempId || pending.entityId} (${correlationId})`,
    );

    try {
      pending.rollback();
    } catch (e) {
      console.error(
        `[EntityStateStore] Rollback failed for ${correlationId}:`,
        e,
      );
    }
    this.pendingOptimistic.delete(correlationId);
  }

  hasPendingOptimistic(correlationId: string): boolean {
    return this.pendingOptimistic.has(correlationId);
  }

  isStaleVersion(
    eventVersion: number | undefined,
    localVersion: number | undefined,
  ): boolean {
    if (eventVersion === undefined || localVersion === undefined) {
      return false;
    }
    return localVersion >= eventVersion;
  }

  get pendingOptimisticCount(): number {
    return this.pendingOptimistic.size;
  }

  /**
   * Replace an optimistic entity with the real data from SSE.
   * Used for create operations where we need to replace temp ID with real ID.
   */
  private replaceOptimisticEntity(
    entityType: OptimisticEntityType,
    tempId: string,
    realData: unknown,
  ): void {
    switch (entityType) {
      case 'flow': {
        const flows = this.currentFlows;
        if (flows) {
          const realItem = normalizeFlowDates(realData as Flow);
          const updated = flows.map((i) => (i.id === tempId ? realItem : i));
          this.flowsSubject.next(updated);

          if (this.selectedFlowSubject.value?.id === tempId) {
            this.selectedFlowSubject.next(realItem);
          }
        }
        break;
      }
      case 'account': {
        const accounts = this.currentAccounts;
        if (accounts) {
          const realAccount = realData as Account;
          const updated = accounts.map((a) =>
            a.id === tempId ? realAccount : a,
          );
          this.accountsSubject.next(updated);

          if (this.selectedAccountSubject.value?.id === tempId) {
            this.selectedAccountSubject.next(realAccount);
          }
        }
        break;
      }
      case 'category': {
        const categories = this.currentCategories;
        if (categories) {
          const realCategory = realData as Category;
          const updated = categories.map((c) =>
            c.id === tempId
              ? { ...realCategory, children: [] as Category[] }
              : { ...c, children: [] as Category[] },
          );
          this.rebuildCategoryHierarchy(updated);
          this.categoriesSubject.next(updated);

          if (this.selectedCategorySubject.value?.id === tempId) {
            this.selectedCategorySubject.next(realCategory);
          }
        }
        break;
      }
      case 'budget': {
        const budgets = this.currentBudgets;
        if (budgets) {
          const realBudget = realData as Budget;
          const updated = budgets.map((b) =>
            b.id === tempId ? realBudget : b,
          );
          this.budgetsSubject.next(updated);

          if (this.selectedBudgetSubject.value?.id === tempId) {
            this.selectedBudgetSubject.next(realBudget);
          }
        }
        break;
      }
      case 'flow-event': {
        const changes = this.changesSubject.value;
        if (changes) {
          const realChange = normalizeChangeDates(realData as FlowEventChange);
          const [tempSchId, tempPos] = tempId.split('|');
          const updated = changes.map((c) =>
            c.schId === tempSchId && c.pos === Number(tempPos) ? realChange : c,
          );
          this.changesSubject.next(updated);
        }
        break;
      }
    }
  }

  /**
   * Rebuild category hierarchy in place.
   * Sorts by sort field and rebuilds parent-child relationships.
   */
  rebuildCategoryHierarchy(categories: Category[]): void {
    categories.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

    for (const cat of categories) {
      if (cat.par) {
        const parent = categories.find((c) => c.id === cat.par);
        if (parent) {
          parent.children!.push(cat);
        }
      }
    }
  }

  // ============= REFETCH HELPERS =============

  refetchCurrentBudget(): void {
    if (!this._budgetId) return;

    console.info(
      '[SSE] Out-of-order event detected, triggering background sync',
    );
    // Reset to 0 rather than stamping Date.now(): the client clock may be
    // ahead of the server, which would make every subsequent SERVER event
    // timestamp look out of order (dropped, plus another forced refetch that
    // re-arms the bad timestamp). Only genuine server event timestamps may be
    // stored here. Correctness after a forced refetch is protected by the
    // per-entity ver guards and id-exists checks, not by this timestamp.
    this._lastEventTimestamp = 0;
    this.budgetRefreshRequiredSubject.next();
  }

  // ============= DATA MANAGEMENT =============

  clearAllData(): void {
    this.budgetsSubject.next(null);
    this.selectedBudgetSubject.next(null);
    this.accountsSubject.next(null);
    this.selectedAccountSubject.next(null);
    this.categoriesSubject.next(null);
    this.selectedCategorySubject.next(null);
    this.flowsSubject.next(null);
    this.selectedFlowSubject.next(null);
    this.changesSubject.next(null);
    this.selectedHistoryItemSubject.next(null);
    this._budgetId = null;
    this._lastEventTimestamp = 0;
    this.lastHeartbeatTime = 0;
    this.pendingOptimistic.clear();
  }

  dispose(): void {
    this.budgetsSubject.complete();
    this.selectedBudgetSubject.complete();
    this.accountsSubject.complete();
    this.selectedAccountSubject.complete();
    this.categoriesSubject.complete();
    this.selectedCategorySubject.complete();
    this.flowsSubject.complete();
    this.selectedFlowSubject.complete();
    this.changesSubject.complete();
    this.selectedHistoryItemSubject.complete();
    this.historyRefreshTriggerSubject.complete();
    this.historyItemsRemovedSubject.complete();
    this.historyItemsAddedSubject.complete();
  }
}
