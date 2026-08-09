/**
 * Domain SSE event types and type guards.
 *
 * Pure type definitions - no runtime dependencies.
 * This is the app's SSE event vocabulary: what entity events look like over the wire.
 */

/**
 * Wire constant (Item -> Flow rename): the SSE event-type string for Flow
 * Event Change events. Renamed from 'item-event' to 'flow-event' in slice 5.2
 * in lockstep with the backend (complete wire rename, owner decision L5).
 * This constant is the single mobile source of the string.
 */
export const FLOW_EVENT_CHANGE_SSE_TYPE = 'flow-event' as const;

/**
 * Event types that match backend DataChangeEvent discriminated union
 */
export type EventType =
  | 'subscription'
  | 'budget'
  | 'account'
  | 'category'
  | 'flow'
  | 'flow-event'
  | 'history'
  | 'bulk'
  | 'composite'
  | 'ai-quota'
  | 'theme'
  | 'icon-set'
  | 'icon-generation-progress'
  | 'notification'
  | 'receipt'
  | 'receipt-bulk'
  | 'receipt-batch'
  | 'receipt-sync'
  | 'app-update'
  | 'credit-balance'
  | 'plaid_transactions_fetched'
  | 'plaid_item_updated'
  | 'plaid_item_deleted';

/**
 * Operation types for data changes
 */
export type OperationType =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'progress'
  | 'complete';

/**
 * Base structure for all data change events
 */
export interface DataChangeEvent {
  eventType: EventType;
  operation: OperationType;
  entityId?: string;
  timestamp: string;
  correlationId?: string;
  data?: any;
}

/**
 * One account's server-authoritative balance move (D9 / slice 7b).
 * Amounts are minor units (cents). `before` and `after` are the exact
 * post-commit balances the server returned, never a client prediction.
 */
export interface BalanceChange {
  accountId: string;
  before: number;
  after: number;
}

/** Where a balance change originated, tagged by the backend for attribution. */
export type BalanceChangeSource = 'receipt' | 'transaction' | 'plaid';

/**
 * The balance-change signal the backend attaches to a composite SSE event's
 * `data` (slice 7b-1). The before/after balance toast (slice 7b-2) reads this
 * off composite events that match the user's own correlation ID. Empty
 * `balanceChanges` (e.g. a bank-matched receipt) means no balance moved, so no
 * toast.
 */
export interface CompositeBalanceSignal {
  balanceChanges?: BalanceChange[];
  source?: BalanceChangeSource;
}

/**
 * Receipt events (receipt plan 1, section 7.5). `data` is a summary
 * payload (id, ver, parse state, merchant, date, total, attachment,
 * lineCount, review) - enough to update a list row without a fetch.
 * Clients apply an event only when data.ver exceeds the local version.
 */
export interface ReceiptChangeEvent extends DataChangeEvent {
  eventType: 'receipt';
  entityId: string;
  budgetId: string;
  data: any;
}

/** Bulk tier: one logical operation touching 2..200 receipts; data is an
 * array of summaries, chunked at 50 per event. */
export interface ReceiptBulkChangeEvent extends DataChangeEvent {
  eventType: 'receipt-bulk';
  operation: 'updated';
  budgetId: string;
  data: any[];
}

/** Excessive tier (Plan 3 bulk backfill): a batch emits no per-entity
 * events, only throttled `progress` (counts) and a terminal `complete`
 * that triggers one list refetch. `data` is a ReceiptBatchProgress. */
export interface ReceiptBatchChangeEvent extends DataChangeEvent {
  eventType: 'receipt-batch';
  operation: 'progress' | 'complete';
  budgetId: string;
  data: any;
}

/** Payload of a `receipt-sync` event (receipt-based budgeting v2, S4/S7):
 * `progress` carries the job phase; `complete` carries the terminal state
 * ('ready' | 'failed') - the client refetches the sync status on a terminal,
 * so the payload stays tiny. */
export interface ReceiptSyncEventData {
  phase?: 'evidence' | 'model' | 'finalize';
  state?: 'ready' | 'failed';
  error?: string;
  blocked?: 'credits';
  residueHash?: string;
}

/** Sync job events (publish-only, routed by budgetId to all members, like
 * receipt-batch): three `progress` phases at most, then one `complete`. */
export interface ReceiptSyncChangeEvent extends DataChangeEvent {
  eventType: 'receipt-sync';
  operation: 'progress' | 'complete';
  budgetId: string;
  data: ReceiptSyncEventData;
}

export interface BudgetChangeEvent extends DataChangeEvent {
  eventType: 'budget';
  entityId: string;
  data: any;
}

export interface AccountChangeEvent extends DataChangeEvent {
  eventType: 'account';
  entityId: string;
  budgetId: string;
  data: any;
  /**
   * Slice 7b-3 / D9: present when this account-update event accompanies a balance
   * MOVE (a manual single-transaction edit, or a receipt delete/detach/re-confirm).
   * The before/after balance toast (useBalanceChangeToast) reads `{ before, after }`
   * for the account `entityId`; absent on a plain field edit that moved no balance.
   */
  balanceChange?: { before: number; after: number };
  balanceSource?: BalanceChangeSource;
}

export interface CategoryChangeEvent extends DataChangeEvent {
  eventType: 'category';
  entityId: string;
  budgetId: string;
  data: any;
}

export interface FlowChangeEvent extends DataChangeEvent {
  eventType: 'flow';
  entityId: string;
  budgetId: string;
  data: any;
}

/**
 * Flow Event change event: a change to a FlowEventChange record (a persisted
 * per-event override). SSE event type 'flow-event' (FLOW_EVENT_CHANGE_SSE_TYPE);
 * the `flowId` envelope FIELD mirrors the `flow_id` DB column (both renamed in
 * slice 6.1). The `data` payload's own `itemId` field is the shared
 * FlowEventChange wire key (recorded accepted debt, unchanged).
 */
export interface FlowEventChangeEvent extends DataChangeEvent {
  eventType: typeof FLOW_EVENT_CHANGE_SSE_TYPE;
  entityId: string;
  budgetId: string;
  flowId: string;
  data: any;
}

export interface HistoryChangeEvent extends DataChangeEvent {
  eventType: 'history';
  entityId: string;
  budgetId: string;
  data: any;
}

export interface BulkChangeEvent extends DataChangeEvent {
  eventType: 'bulk';
  operation: 'updated';
  budgetId?: string;
  changes: Array<{
    entityType: string;
    entityId: string;
    data: any;
  }>;
  context?: {
    action: string;
    description?: string;
  };
}

export interface CompositeChangeEvent extends DataChangeEvent {
  eventType: 'composite';
  budgetId?: string;
  affectedEntities: {
    budgets?: string[];
    flows?: string[];
    flowEvents?: string[];
    history?: string[];
    accounts?: string[];
    categories?: string[];
    changeRecords?: string[];
  };
  context: {
    action: string;
    primaryEntityId: string;
    description?: string;
  };
}

export interface SubscriptionChangeEvent extends DataChangeEvent {
  eventType: 'subscription';
  entityId: string;
  data: any;
}

export interface AiQuotaChangeEvent extends DataChangeEvent {
  eventType: 'ai-quota';
  operation: 'updated';
  data: {
    percentUsed: number;
    usedCents: number;
    limitCents: number;
    remainingCents: number;
  };
}

export type IconGenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion'
  | 'metadata-suggestion';

export interface IconGenerationProgressEvent extends DataChangeEvent {
  eventType: 'icon-generation-progress';
  operation: 'progress';
  iconSetId: string;
  iconKey: string;
  step: IconGenerationStep;
  status: 'complete' | 'retry';
}

export interface AppUpdateChangeEvent extends DataChangeEvent {
  eventType: 'app-update';
  operation: 'created';
  data: {
    version: string;
    releaseNotes?: string | null;
  };
}

export interface CreditBalanceChangeEvent extends DataChangeEvent {
  eventType: 'credit-balance';
  operation: 'updated';
  data: {
    total: number;
    activePacks: number;
    nextExp: string | null;
    packs: unknown[];
  };
}

export interface ThemeChangeEvent extends DataChangeEvent {
  eventType: 'theme';
  entityId: string;
  data: {
    id: string;
    nm: string;
    desc?: string;
    pub: boolean;
    ai: boolean;
    ver?: number;
    crt: string;
    upd: string;
  } | null;
}

export interface IconSetChangeEvent extends DataChangeEvent {
  eventType: 'icon-set';
  entityId: string;
  data: {
    id: string;
    nm: string;
    desc?: string;
    icnStyle?: string;
    pub: boolean;
    lineThk: string;
    cornerSmoothing: number;
    useDef: boolean;
    ver?: number;
    crt: string;
    upd: string;
  } | null;
}

export interface SystemEvent {
  type: 'connected' | 'heartbeat' | 'shutdown';
  timestamp?: string;
  connectionId?: string;
  message?: string;
}

// Type guards

export function isBudgetChangeEvent(
  event: DataChangeEvent,
): event is BudgetChangeEvent {
  return event.eventType === 'budget';
}

export function isAccountChangeEvent(
  event: DataChangeEvent,
): event is AccountChangeEvent {
  return event.eventType === 'account';
}

export function isCategoryChangeEvent(
  event: DataChangeEvent,
): event is CategoryChangeEvent {
  return event.eventType === 'category';
}

export function isFlowChangeEvent(
  event: DataChangeEvent,
): event is FlowChangeEvent {
  return event.eventType === 'flow';
}

export function isFlowEventChangeEvent(
  event: DataChangeEvent,
): event is FlowEventChangeEvent {
  return event.eventType === FLOW_EVENT_CHANGE_SSE_TYPE;
}

export function isHistoryChangeEvent(
  event: DataChangeEvent,
): event is HistoryChangeEvent {
  return event.eventType === 'history';
}

export function isBulkChangeEvent(
  event: DataChangeEvent,
): event is BulkChangeEvent {
  return event.eventType === 'bulk';
}

export function isCompositeChangeEvent(
  event: DataChangeEvent,
): event is CompositeChangeEvent {
  return event.eventType === 'composite';
}

export function isSubscriptionChangeEvent(
  event: DataChangeEvent,
): event is SubscriptionChangeEvent {
  return event.eventType === 'subscription';
}

export function isAiQuotaChangeEvent(
  event: DataChangeEvent,
): event is AiQuotaChangeEvent {
  return event.eventType === 'ai-quota';
}

export function isIconGenerationProgressEvent(
  event: DataChangeEvent,
): event is IconGenerationProgressEvent {
  return event.eventType === 'icon-generation-progress';
}

export function isAppUpdateChangeEvent(
  event: DataChangeEvent,
): event is AppUpdateChangeEvent {
  return event.eventType === 'app-update';
}

export function isCreditBalanceChangeEvent(
  event: DataChangeEvent,
): event is CreditBalanceChangeEvent {
  return event.eventType === 'credit-balance';
}
