/**
 * Event System Type Definitions
 *
 * This file contains the discriminated union types for the SSE event system.
 * All events flow through a single Pub/Sub topic and are routed based on their type.
 */

import type {
  Budget,
  FlowTopic,
  FlowEventChange,
  Account,
  Category,
  HistoryItem,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  Theme,
  IconSet,
  Notification,
  ReceiptSummary,
  ReceiptBatchProgress,
  ReceiptSyncPhase,
  ShoppingListSummary,
  ShoppingListItem,
  RecipeSummary,
  ProductFlowMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { MAX_RECEIPT_IDS_PER_EVENT } from '@my-eb-app/shared/schemas/budget-tracker';
import type { CreditBalance } from '@my-eb-app/shared';

// Import Subscription from backend repository
import type { Subscription } from '../repositories/subscription.repository';

/**
 * Single topic for all entity changes
 */
export const DATA_CHANGES_TOPIC = 'data-changes';

/**
 * Wire constant (Item -> Flow rename): the SSE event-type string for Flow
 * Event Change events. Renamed from 'item-event' to 'flow-event' in slice 5.2
 * (complete wire rename, owner decision L5 - no deployed clients to protect).
 * Backend and mobile flip in lockstep; this constant is the single backend
 * source of the string.
 */
export const FLOW_EVENT_CHANGE_SSE_TYPE = 'flow-event' as const;

/**
 * Base event structure with discriminator
 */
export interface BaseChangeEvent {
  eventType:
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
    | 'shopping-list'
    | 'shopping-list-item'
    | 'recipe'
    | 'product-mapping'
    | 'app-update'
    | 'credit-balance'
    | 'plaid_transactions_fetched'
    | 'plaid_item_updated'
    | 'plaid_item_deleted'
    | 'user:disabled';
  operation: 'created' | 'updated' | 'deleted' | 'progress' | 'complete';
  userId?: string; // User who triggered the event (for routing when available)
  sharedUserIds?: string[]; // Users with shared access (for budget sharing)
  broadcastToAll?: boolean; // If true, broadcast to ALL connected users (for system events)
  timestamp: string; // ISO 8601 timestamp
  correlationId?: string; // For request tracing
}

/**
 * Subscription change event
 */
export interface SubscriptionChangeEvent extends BaseChangeEvent {
  eventType: 'subscription';
  entityId: string;
  data: Subscription;
}

/**
 * Budget change event
 */
export interface BudgetChangeEvent extends BaseChangeEvent {
  eventType: 'budget';
  entityId: string;
  data: Budget;
}

/**
 * Where a server-authoritative balance change originated (slice 7b / D9). Tagged
 * onto the SSE so the mobile before/after balance toast can attribute it.
 */
export type BalanceChangeSource = 'receipt' | 'transaction' | 'plaid';

/**
 * Account change event
 */
export interface AccountChangeEvent extends BaseChangeEvent {
  eventType: 'account';
  entityId: string;
  budgetId: string;
  data: Account;
  /**
   * Slice 7b-3 / D9: present when this account-update event accompanies a balance
   * MOVE - a manual single-transaction add/edit/delete, or a receipt reversal
   * (delete / detach / re-confirm). Carries the server-authoritative `{ before,
   * after }` (minor units) so the mobile balance toast shows the change; existing
   * account-sync handlers ignore it. Absent on a plain field edit that moved no
   * balance.
   */
  balanceChange?: { before: number; after: number };
  balanceSource?: BalanceChangeSource;
}

/**
 * Category change event
 */
export interface CategoryChangeEvent extends BaseChangeEvent {
  eventType: 'category';
  entityId: string;
  budgetId: string;
  data: Category;
}

/**
 * Flow change event (the budget parent; SSE event type 'flow')
 *
 * CRITICAL: data MUST be a complete Flow object including full category and account objects.
 */
export interface FlowChangeEvent extends BaseChangeEvent {
  eventType: 'flow';
  entityId: string;
  budgetId: string;
  data: FlowTopic; // Must include full category and account objects
}

/**
 * Flow Event change event
 * Represents changes to FlowEventChange records (persistent modifications to
 * scheduled events). SSE event type 'flow-event' (FLOW_EVENT_CHANGE_SSE_TYPE).
 * The `flowId` envelope FIELD mirrors the `flow_id` DB column (both renamed
 * in slice 6.1 / migration 107). The `data` payload's OWN `itemId` field is
 * the shared FlowEventChange wire key (recorded accepted debt, unchanged).
 */
export interface FlowEventChangeEvent extends BaseChangeEvent {
  eventType: typeof FLOW_EVENT_CHANGE_SSE_TYPE;
  entityId: string;
  budgetId: string;
  flowId: string;
  data: FlowEventChange;
}

/**
 * History change event
 */
export interface HistoryChangeEvent extends BaseChangeEvent {
  eventType: 'history';
  entityId: string;
  budgetId: string;
  data: HistoryItem;
}

/**
 * Bulk update event for multiple related changes
 *
 * CRITICAL: All entities in 'data' field MUST be COMPLETE objects.
 * See CompositeChangeEvent documentation for detailed requirements.
 */
export interface BulkChangeEvent extends BaseChangeEvent {
  eventType: 'bulk';
  operation: 'updated';
  budgetId?: string;
  changes: Array<{
    entityType: 'flow' | 'flow-event' | 'budget' | 'account' | 'category';
    entityId: string;
    data: unknown; // MUST be complete entity object with all nested references
  }>;
  context?: {
    action:
      | 'reorder'
      | 'drag-drop'
      | 'batch-edit'
      | 'account-ref-update'
      | 'category-ref-update';
    description?: string;
  };
}

/**
 * Composite event for operations affecting multiple entity types
 *
 * CRITICAL ARCHITECTURE DECISION: Complete Object Requirement
 *
 * All entity data in SSE events (data field) MUST contain COMPLETE objects with
 * ALL nested references fully populated. This is critical for two reasons:
 *
 * 1. SCALABILITY: With shared/public budgets, sending complete objects prevents
 *    N clients from making M simultaneous fetch requests to the backend.
 *    Example: 100 users sharing a budget would make 100 GET requests without this.
 *
 * 2. CORRECTNESS: Frontend uses direct replacement (not merging) to update state.
 *    Partial objects would corrupt in-memory state by wiping out missing fields.
 *    Example: Item without category/account objects causes crashes on access.
 *
 * IMPLEMENTATION REQUIREMENTS:
 * - Flows: MUST include full category and account objects (use flowRepository.findById())
 * - Accounts: MUST include all fields (already done in account.repository.ts)
 * - Categories: MUST include all fields + children array (already done in category.repository.ts)
 * - NO partial updates - if you can't include complete data, trigger a fetch instead
 *
 * See history.repository.ts line 704-714 for reference implementation.
 */
export interface CompositeChangeEvent extends BaseChangeEvent {
  eventType: 'composite';
  operation: 'updated' | 'deleted' | 'created';
  budgetId?: string;
  affectedEntities: {
    budgets?: string[]; // Budget IDs affected
    flows?: string[]; // Flow IDs that were updated
    flowEvents?: string[]; // Flow Event IDs affected
    history?: string[]; // History entries created
    accounts?: string[]; // Account IDs affected
    categories?: string[]; // Category IDs affected
    changeRecords?: string[]; // Change records deleted
  };
  // CRITICAL: Must contain COMPLETE entity objects with all nested references populated
  // See documentation above for detailed requirements
  data?: {
    budgets?: unknown[];
    flows?: unknown[]; // Must include full category/account objects
    flowEvents?: unknown[];
    history?: unknown[];
    accounts?: unknown[]; // Must include all account fields
    categories?: unknown[]; // Must include all fields + children array
  };
  context: {
    action:
      | 'resolve-event'
      | 'delete-event'
      | 'restore-budget'
      | 'ai-transaction-match'
      | 'batch-resolve'
      | 'receipt-reverse'
      | 'batch-edit'
      | 'data-retention-cleanup'
      | 'budget-cascade-delete'
      | 'ai-budget-creation'
      | 'backup-restore';
    primaryEntityId: string; // The main entity that triggered this
    description?: string;
  };
}

/**
 * AI Quota change event
 * Sent when a user's AI usage quota is updated (after image generation, etc.)
 */
export interface AiQuotaChangeEvent extends BaseChangeEvent {
  eventType: 'ai-quota';
  operation: 'updated';
  data: {
    percentUsed: number;
    usedCents: number;
    limitCents: number;
    remainingCents: number;
  };
}

/**
 * Theme change event
 * Sent when a theme is created, updated, or deleted
 * Used to sync theme changes across user's devices/tabs
 */
export interface ThemeChangeEvent extends BaseChangeEvent {
  eventType: 'theme';
  entityId: string; // Theme ID
  data: Theme | null; // null for delete operations
}

/**
 * Icon Set change event
 * Sent when an icon set is created, updated, or deleted
 * Used to sync icon set changes across user's devices/tabs
 */
export interface IconSetChangeEvent extends BaseChangeEvent {
  eventType: 'icon-set';
  entityId: string; // Icon set ID
  data: IconSet | null; // null for delete operations
}

/**
 * Icon Generation Progress event
 * Sent during AI icon generation to show real-time progress
 * Routed ONLY to the requesting user via Firebase UID
 */
export type IconGenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion'
  | 'metadata-suggestion';

export interface IconGenerationProgressEvent extends BaseChangeEvent {
  eventType: 'icon-generation-progress';
  operation: 'progress';
  iconSetId: string;
  iconKey: string;
  step: IconGenerationStep;
  /** 'complete' = step finished, 'retry' = step is restarting (e.g., text detected in image) */
  status: 'complete' | 'retry';
}

/**
 * Notification created: real-time delivery of one new notification (budget
 * invites, access changes, bank alerts, ...) to its recipient.
 */
export interface NotificationCreatedEvent extends BaseChangeEvent {
  eventType: 'notification';
  operation: 'created';
  data: {
    notification: Notification;
  };
}

/**
 * Notifications removed in bulk: the recipient's stored notifications changed
 * without a row to deliver, so the client refetches its list. Today the only
 * reason is a budget deletion (migration 155 deletes every notification about
 * the budget and prunes bill digests). The budget id travels only inside
 * `data`, never as a top-level `budgetId`: the budget is gone, and the event is
 * routed to the one recipient in `userId`, not to the budget's members.
 */
export interface NotificationsInvalidatedEvent extends BaseChangeEvent {
  eventType: 'notification';
  operation: 'deleted';
  data: {
    reason: 'budget-deleted';
    budgetId: string;
  };
}

/**
 * Notification change event (discriminated by `operation`).
 */
export type NotificationChangeEvent =
  | NotificationCreatedEvent
  | NotificationsInvalidatedEvent;

/**
 * Receipt change event (receipt plan 1 section 7.5, single tier).
 * Carries summary fields only - enough to render a list row without a
 * fetch. Line items never travel over SSE; clients apply events only when
 * data.ver exceeds the local version (version-gated application).
 */
export interface ReceiptChangeEvent extends BaseChangeEvent {
  eventType: 'receipt';
  entityId: string;
  budgetId: string;
  data: ReceiptSummary;
}

/**
 * Receipt bulk change event (plan 1 section 7.5, bulk tier).
 * One logical operation touching 2..200 receipts (bulk attach, lifecycle
 * detach from a schedule edit). Chunked at MAX_RECEIPT_IDS_PER_EVENT
 * summaries per event; inner per-receipt publishes are suppressed.
 */
export interface ReceiptBulkChangeEvent extends BaseChangeEvent {
  eventType: 'receipt-bulk';
  operation: 'updated';
  budgetId: string;
  data: ReceiptSummary[];
}

/**
 * Receipt batch change event (plan 1 section 7.5, excessive tier; Plan 3
 * bulk backfill). A backfill batch emits NO per-entity receipt events at
 * all - only throttled `progress` (counts, transient/lossy) and one
 * terminal `complete` (client-triggered when uploads finish) that makes
 * every connected client refetch the list once. Routed by budgetId like
 * receipt-bulk. Carries no per-receipt rows: counts only.
 */
export interface ReceiptBatchChangeEvent extends BaseChangeEvent {
  eventType: 'receipt-batch';
  operation: 'progress' | 'complete';
  budgetId: string;
  data: ReceiptBatchProgress;
}

/**
 * Payload of a `receipt-sync` event. `progress` events carry `phase`;
 * `complete` events carry the terminal `state` ('ready' on success, 'failed'
 * on a retryable E1 failure) - the client refetches the sync status on
 * either terminal, so this payload stays counts-free and tiny.
 */
export interface ReceiptSyncEventData {
  /** Where a running job is (progress events). */
  phase?: ReceiptSyncPhase;
  /** Terminal outcome (complete events). */
  state?: 'ready' | 'failed';
  /** User-facing failure reason (state 'failed'). */
  error?: string;
  /** Failure was the out-of-credits block (purchase surface). */
  blocked?: 'credits';
  /** The build-input hash the job computed (state 'ready'). */
  residueHash?: string;
}

/**
 * Receipt sync job event (receipt-based budgeting v2, slice S4). The async
 * build/sync job publishes throttle-free progress (three phases max) and one
 * terminal `complete` per run. Routed by budgetId to all members, like
 * receipt-batch. Publish-only: the SSE connection layer is untouched.
 */
export interface ReceiptSyncChangeEvent extends BaseChangeEvent {
  eventType: 'receipt-sync';
  operation: 'progress' | 'complete';
  budgetId: string;
  data: ReceiptSyncEventData;
}

/**
 * Shopping list change event (shopping-list + recipes plan, section 10).
 * Mirrors the receipt event pattern: carries a COMPLETE, version-stamped list
 * header (`ShoppingListSummary`) so a collaborator can render the row without a
 * fetch. Item rows travel as their own `shopping-list-item` events. Clients
 * apply an event only when `data.ver` exceeds the local version (D15).
 */
export interface ShoppingListChangeEvent extends BaseChangeEvent {
  eventType: 'shopping-list';
  entityId: string; // list id
  budgetId: string;
  data: ShoppingListSummary;
}

/**
 * Shopping list item change event (plan section 10). Carries the COMPLETE,
 * version-stamped stored item - never the per-viewer price enrichment, which
 * each collaborator computes locally (D8). `listId` lets clients route the item
 * to its list without parsing `data`.
 */
export interface ShoppingListItemChangeEvent extends BaseChangeEvent {
  eventType: 'shopping-list-item';
  entityId: string; // item id
  budgetId: string;
  listId: string;
  data: ShoppingListItem;
}

/**
 * Recipe change event (plan section 10). Carries a COMPLETE, version-stamped
 * recipe header (`RecipeSummary`); ingredients never travel over SSE (prices
 * are per-viewer, D8). Version-gated apply (D15).
 */
export interface RecipeChangeEvent extends BaseChangeEvent {
  eventType: 'recipe';
  entityId: string; // recipe id
  budgetId: string;
  data: RecipeSummary;
}

/**
 * Product -> budget Flow mapping change event (product-budget-item-mapping plan,
 * Step 2). Carries the COMPLETE, version-stamped mapping so a collaborator can
 * apply the rule change (or removal) without a fetch. Version-gated apply (D15).
 * On 'delete', `data` is the mapping as it was just before removal.
 */
export interface ProductMappingChangeEvent extends BaseChangeEvent {
  eventType: 'product-mapping';
  entityId: string; // mapping id
  budgetId: string;
  data: ProductFlowMapping;
}

/**
 * App Update change event
 * Sent to ALL connected users when a new app version is deployed
 * This is a system-wide broadcast event (uses broadcastToAll flag)
 */
export interface AppUpdateChangeEvent extends BaseChangeEvent {
  eventType: 'app-update';
  operation: 'created';
  broadcastToAll: true;
  data: {
    version: string;
    releaseNotes?: string | null;
  };
}

/**
 * Credit Balance change event
 * Sent when a user's credit balance changes (purchase, consumption, refund, etc.)
 * Routed to the user via Firebase UID to sync balance across devices/tabs
 */
export interface CreditBalanceChangeEvent extends BaseChangeEvent {
  eventType: 'credit-balance';
  operation: 'updated';
  data: CreditBalance;
}

/**
 * Plaid transactions fetched event
 * Sent when transactions are fetched from Plaid for linked accounts
 */
export interface PlaidTransactionsFetchedEvent extends BaseChangeEvent {
  eventType: 'plaid_transactions_fetched';
  operation: 'created';
  itemId: string;
  accountIds: string[];
  newTransactionCount: number;
}

/**
 * Plaid item updated event
 * Sent when a Plaid item's status changes (e.g., after re-authentication)
 */
export interface PlaidItemUpdatedEvent extends BaseChangeEvent {
  eventType: 'plaid_item_updated';
  operation: 'updated';
  itemId: string;
  status: 'active' | 'requires_update' | 'disabled';
}

/**
 * Plaid item deleted event
 * Sent when a Plaid item is disconnected/deleted
 */
export interface PlaidItemDeletedEvent extends BaseChangeEvent {
  eventType: 'plaid_item_deleted';
  operation: 'deleted';
  itemId: string;
}

/**
 * Discriminated union for type-safe event handling
 */
export type DataChangeEvent =
  | SubscriptionChangeEvent
  | BudgetChangeEvent
  | AccountChangeEvent
  | CategoryChangeEvent
  | FlowChangeEvent
  | FlowEventChangeEvent
  | HistoryChangeEvent
  | BulkChangeEvent
  | CompositeChangeEvent
  | AiQuotaChangeEvent
  | ThemeChangeEvent
  | IconSetChangeEvent
  | IconGenerationProgressEvent
  | NotificationChangeEvent
  | ReceiptChangeEvent
  | ReceiptBulkChangeEvent
  | ReceiptBatchChangeEvent
  | ReceiptSyncChangeEvent
  | ShoppingListChangeEvent
  | ShoppingListItemChangeEvent
  | RecipeChangeEvent
  | ProductMappingChangeEvent
  | AppUpdateChangeEvent
  | CreditBalanceChangeEvent
  | PlaidTransactionsFetchedEvent
  | PlaidItemUpdatedEvent
  | PlaidItemDeletedEvent
  | UserDisabledEvent;

/**
 * Type guard functions for narrowing event types
 */
export function isSubscriptionChangeEvent(
  event: DataChangeEvent,
): event is SubscriptionChangeEvent {
  return event.eventType === 'subscription';
}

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

export function isAiQuotaChangeEvent(
  event: DataChangeEvent,
): event is AiQuotaChangeEvent {
  return event.eventType === 'ai-quota';
}

export function isThemeChangeEvent(
  event: DataChangeEvent,
): event is ThemeChangeEvent {
  return event.eventType === 'theme';
}

export function isIconSetChangeEvent(
  event: DataChangeEvent,
): event is IconSetChangeEvent {
  return event.eventType === 'icon-set';
}

export function isIconGenerationProgressEvent(
  event: DataChangeEvent,
): event is IconGenerationProgressEvent {
  return event.eventType === 'icon-generation-progress';
}

export function isNotificationChangeEvent(
  event: DataChangeEvent,
): event is NotificationChangeEvent {
  return event.eventType === 'notification';
}

export function isReceiptChangeEvent(
  event: DataChangeEvent,
): event is ReceiptChangeEvent {
  return event.eventType === 'receipt';
}

export function isReceiptBulkChangeEvent(
  event: DataChangeEvent,
): event is ReceiptBulkChangeEvent {
  return event.eventType === 'receipt-bulk';
}

export function isShoppingListChangeEvent(
  event: DataChangeEvent,
): event is ShoppingListChangeEvent {
  return event.eventType === 'shopping-list';
}

export function isShoppingListItemChangeEvent(
  event: DataChangeEvent,
): event is ShoppingListItemChangeEvent {
  return event.eventType === 'shopping-list-item';
}

export function isRecipeChangeEvent(
  event: DataChangeEvent,
): event is RecipeChangeEvent {
  return event.eventType === 'recipe';
}

export function isProductMappingChangeEvent(
  event: DataChangeEvent,
): event is ProductMappingChangeEvent {
  return event.eventType === 'product-mapping';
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

export function isPlaidTransactionsFetchedEvent(
  event: DataChangeEvent,
): event is PlaidTransactionsFetchedEvent {
  return event.eventType === 'plaid_transactions_fetched';
}

export function isPlaidItemUpdatedEvent(
  event: DataChangeEvent,
): event is PlaidItemUpdatedEvent {
  return event.eventType === 'plaid_item_updated';
}

export function isPlaidItemDeletedEvent(
  event: DataChangeEvent,
): event is PlaidItemDeletedEvent {
  return event.eventType === 'plaid_item_deleted';
}

/**
 * Helper function to create a base event
 */
export function createBaseEvent(
  eventType: BaseChangeEvent['eventType'],
  operation: BaseChangeEvent['operation'],
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): BaseChangeEvent {
  return {
    eventType,
    operation,
    userId,
    sharedUserIds,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}

/**
 * Helper functions to create specific events
 */
export function createBudgetChangeEvent(
  operation: BaseChangeEvent['operation'],
  userId: string,
  entityId: string,
  data: Budget,
  sharedUserIds?: string[],
  correlationId?: string,
): BudgetChangeEvent {
  return {
    ...createBaseEvent(
      'budget',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'budget',
    entityId,
    data,
  };
}

export function createFlowChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  data: FlowTopic,
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): FlowChangeEvent {
  return {
    ...createBaseEvent('flow', operation, userId, sharedUserIds, correlationId),
    eventType: 'flow',
    entityId,
    budgetId,
    data,
  };
}

export function createFlowEventChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  flowId: string,
  data: FlowEventChange,
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): FlowEventChangeEvent {
  return {
    ...createBaseEvent(
      FLOW_EVENT_CHANGE_SSE_TYPE,
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: FLOW_EVENT_CHANGE_SSE_TYPE,
    entityId,
    budgetId,
    flowId,
    data,
  };
}

export function createBulkChangeEvent(
  changes: BulkChangeEvent['changes'],
  context: BulkChangeEvent['context'],
  budgetId?: string,
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): BulkChangeEvent {
  return {
    ...createBaseEvent('bulk', 'updated', userId, sharedUserIds, correlationId),
    eventType: 'bulk',
    operation: 'updated',
    budgetId,
    changes,
    context,
  };
}

export function createCompositeChangeEvent(
  operation: CompositeChangeEvent['operation'],
  affectedEntities: CompositeChangeEvent['affectedEntities'],
  context: CompositeChangeEvent['context'],
  userId?: string,
  budgetId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): CompositeChangeEvent {
  return {
    ...createBaseEvent(
      'composite',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'composite',
    operation,
    budgetId,
    affectedEntities,
    context,
  };
}

/**
 * Helper function to create an account change event
 */
export function createAccountEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  accountId: string,
  data: Account,
  correlationId?: string,
  sharedUserIds?: string[],
  // Slice 7b-3 / D9: a balance-move event also carries the server-authoritative
  // before/after + its source so the mobile balance toast can show it.
  balanceChange?: { before: number; after: number },
  source?: BalanceChangeSource,
): DataChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'account',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'account',
    entityId: accountId,
    entityType: 'account',
    budgetId,
    data,
    ...(balanceChange ? { balanceChange } : {}),
    ...(source ? { balanceSource: source } : {}),
  } as DataChangeEvent;
}

/**
 * Helper function to create a category change event
 */
export function createCategoryEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  categoryId: string,
  data: Category,
  correlationId?: string,
  sharedUserIds?: string[],
): DataChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'category',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'category',
    entityId: categoryId,
    entityType: 'category',
    budgetId,
    data,
  } as DataChangeEvent;
}

/**
 * Helper function to create a history change event
 */
export function createHistoryEvent(
  action: 'create' | 'delete',
  userId: string,
  budgetId: string,
  historyId: string,
  data: HistoryItem | null,
  correlationId?: string,
  sharedUserIds?: string[],
): HistoryChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create' ? 'created' : 'deleted';

  return {
    ...createBaseEvent(
      'history',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'history',
    entityId: historyId,
    budgetId,
    data: data as HistoryItem,
  };
}

/**
 * Helper function to create a Flow change event (the SSE change event for the
 * budget parent - NOT a FlowEvent occurrence; those ride 'flow-event' via
 * createFlowEventChangeEvent).
 */
export function createFlowEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  flowId: string,
  data: FlowTopic,
  correlationId?: string,
  sharedUserIds?: string[],
): FlowChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return createFlowChangeEvent(
    operation,
    flowId,
    budgetId,
    data || ({} as FlowTopic),
    userId,
    sharedUserIds,
    correlationId,
  );
}

/**
 * Helper function to create a generic bulk event with full entity data
 */
export function createBulkEvent(
  entityType: string,
  operation: string,
  budgetId: string,
  entities: Array<{ id: string; data: unknown }>,
  context: unknown,
  userId: string,
  correlationId?: string,
  sharedUserIds?: string[],
): BulkChangeEvent {
  // Format changes based on entity type with full entity data
  const changes: BulkChangeEvent['changes'] = entities.map((entity) => ({
    entityType: entityType as BulkChangeEvent['changes'][0]['entityType'],
    entityId: entity.id,
    data: entity.data,
  }));

  return createBulkChangeEvent(
    changes,
    context as BulkChangeEvent['context'],
    budgetId,
    userId,
    sharedUserIds,
    correlationId,
  );
}

/**
 * Helper function to create a composite event
 */
export function createCompositeEvent(
  operation: string,
  affectedEntities:
    | CompositeChangeEvent['affectedEntities']
    | Array<{ entityType: string; entityId: string; data?: unknown }>,
  budgetId?: string,
  userId?: string,
  correlationId?: string,
  entityData?: CompositeChangeEvent['data'],
  sharedUserIds?: string[],
): CompositeChangeEvent {
  // Convert the simple array format to the expected format
  const formattedEntities: CompositeChangeEvent['affectedEntities'] = {};

  if (Array.isArray(affectedEntities)) {
    for (const entity of affectedEntities) {
      const key =
        entity.entityType === 'flow'
          ? 'flows'
          : entity.entityType === 'history'
            ? 'history'
            : entity.entityType === 'account'
              ? 'accounts'
              : entity.entityType === 'category'
                ? 'categories'
                : entity.entityType === 'flow-event'
                  ? 'flowEvents'
                  : 'flows';
      if (!formattedEntities[key]) {
        formattedEntities[key] = [];
      }
      formattedEntities[key]!.push(entity.entityId);
    }
  } else {
    Object.assign(formattedEntities, affectedEntities);
  }

  const validOperation: CompositeChangeEvent['operation'] = [
    'created',
    'updated',
    'deleted',
  ].includes(operation)
    ? (operation as CompositeChangeEvent['operation'])
    : 'updated';

  // Create a valid context object. 'flowResolved'/'flowDeleted' are INTERNAL
  // operation labels (callers in history.repository); the wire operation is
  // coerced to created/updated/deleted above, only context.action rides.
  const context: CompositeChangeEvent['context'] = {
    action:
      operation === 'flowResolved'
        ? 'resolve-event'
        : operation === 'flowDeleted'
          ? 'delete-event'
          : 'batch-resolve',
    primaryEntityId: budgetId || '',
  };

  return {
    ...createCompositeChangeEvent(
      validOperation,
      formattedEntities,
      context,
      userId,
      budgetId,
      sharedUserIds,
      correlationId,
    ),
    data: entityData,
  };
}

/**
 * Event metadata for debugging and monitoring
 */
export interface EventMetadata {
  eventId: string; // Unique ID for this event
  source: 'api' | 'batch-job' | 'migration' | 'admin';
  version: string; // API version that generated this event
  retryCount?: number;
  originalTimestamp?: string; // For retried events
}

/**
 * Extended event with metadata
 */
export interface DataChangeEventWithMetadata {
  event: DataChangeEvent;
  metadata: EventMetadata;
}

/**
 * Repository-level event helpers that don't require userId
 * These are used by repositories where userId is not available for privacy reasons
 */
export function createRepositoryFlowEventChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  flowId: string,
  data: FlowEventChange,
  correlationId?: string,
): FlowEventChangeEvent {
  return {
    ...createBaseEvent(
      FLOW_EVENT_CHANGE_SSE_TYPE,
      operation,
      undefined,
      undefined,
      correlationId,
    ),
    eventType: FLOW_EVENT_CHANGE_SSE_TYPE,
    entityId,
    budgetId,
    flowId,
    data,
  };
}

/**
 * Account-disabled event. Routed to the banned user's connections; the
 * connection manager force-closes their streams after broadcasting and the
 * client signs out on receipt. skipPendingStorage is always true: a banned
 * user can never ACK, so pending storage would only accumulate junk.
 */
export interface UserDisabledEvent extends BaseChangeEvent {
  eventType: 'user:disabled';
  operation: 'updated';
  metadata: {
    eventId: string;
    source: 'api';
    version: string;
    skipPendingStorage: boolean;
  };
}

export function createUserDisabledEvent(
  firebaseUid: string,
): UserDisabledEvent {
  return {
    ...createBaseEvent('user:disabled', 'updated', firebaseUid),
    eventType: 'user:disabled',
    operation: 'updated',
    metadata: {
      eventId: crypto.randomUUID(),
      source: 'api',
      version: '1.0',
      skipPendingStorage: true,
    },
  };
}

/**
 * Create an AI quota change event
 */
export function createAiQuotaChangeEvent(
  userId: string,
  data: AiQuotaChangeEvent['data'],
  correlationId?: string,
): AiQuotaChangeEvent {
  return {
    ...createBaseEvent('ai-quota', 'updated', userId, undefined, correlationId),
    eventType: 'ai-quota',
    operation: 'updated',
    data,
  };
}

/**
 * Create a theme change event
 * Used to notify clients when a theme is created, updated, or deleted
 * Events are sent only to the owner (not broadcast to community)
 */
export function createThemeChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  data: ThemeChangeEvent['data'],
  userId?: string,
  correlationId?: string,
): ThemeChangeEvent {
  return {
    ...createBaseEvent('theme', operation, userId, undefined, correlationId),
    eventType: 'theme',
    entityId,
    data,
  };
}

/**
 * Create an icon set change event
 * Used to notify clients when an icon set is created, updated, or deleted
 * Events are sent only to the owner (not broadcast to community)
 */
export function createIconSetChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  data: IconSetChangeEvent['data'],
  userId?: string,
  correlationId?: string,
): IconSetChangeEvent {
  return {
    ...createBaseEvent('icon-set', operation, userId, undefined, correlationId),
    eventType: 'icon-set',
    entityId,
    data,
  };
}

/**
 * Create an icon generation progress event
 * Used to send real-time progress updates during AI icon generation
 * Routed ONLY to the requesting user via Firebase UID
 */
export function createIconGenerationProgressEvent(
  userId: string,
  iconSetId: string,
  iconKey: string,
  step: IconGenerationStep,
  correlationId?: string,
  status: 'complete' | 'retry' = 'complete',
): IconGenerationProgressEvent {
  return {
    ...createBaseEvent(
      'icon-generation-progress',
      'progress',
      userId,
      undefined,
      correlationId,
    ),
    eventType: 'icon-generation-progress',
    operation: 'progress',
    iconSetId,
    iconKey,
    step,
    status,
  };
}

/**
 * Create a notification change event
 * Used to send real-time notifications to users (budget invites, updates, etc.)
 * Routed to the target user via Firebase UID
 */
export function createNotificationChangeEvent(
  targetUserId: string,
  notification: Notification,
  correlationId?: string,
): NotificationCreatedEvent {
  return {
    ...createBaseEvent(
      'notification',
      'created',
      targetUserId,
      undefined,
      correlationId,
    ),
    eventType: 'notification',
    operation: 'created',
    data: {
      notification,
    },
  };
}

/**
 * Tell one user their notification list changed because a budget was deleted,
 * so the client refetches it. Routed by Firebase UID (`targetUserId`) only.
 */
export function createNotificationsInvalidatedEvent(
  targetUserId: string,
  budgetId: string,
  correlationId?: string,
): NotificationsInvalidatedEvent {
  return {
    ...createBaseEvent(
      'notification',
      'deleted',
      targetUserId,
      undefined,
      correlationId,
    ),
    eventType: 'notification',
    operation: 'deleted',
    data: { reason: 'budget-deleted', budgetId },
  };
}

/**
 * Create an app update change event
 * Used to notify ALL connected users when a new app version is deployed
 * This is a system-wide broadcast event that goes to all users via broadcastToAll flag
 */
export function createAppUpdateChangeEvent(
  version: string,
  releaseNotes?: string | null,
  correlationId?: string,
): AppUpdateChangeEvent {
  return {
    ...createBaseEvent(
      'app-update',
      'created',
      undefined,
      undefined,
      correlationId,
    ),
    eventType: 'app-update',
    operation: 'created',
    broadcastToAll: true,
    data: {
      version,
      releaseNotes,
    },
  };
}

/**
 * Create a credit balance change event
 * Used to notify user when their credit balance changes (purchase, consumption, etc.)
 * Routed to the user via Firebase UID to sync balance across devices/tabs
 */
export function createCreditBalanceChangeEvent(
  userId: string,
  balance: CreditBalance,
  correlationId?: string,
): CreditBalanceChangeEvent {
  return {
    ...createBaseEvent(
      'credit-balance',
      'updated',
      userId,
      undefined,
      correlationId,
    ),
    eventType: 'credit-balance',
    operation: 'updated',
    data: balance,
  };
}

/**
 * Create a receipt change event (single tier, plan 1 section 7.5).
 */
export function createReceiptEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  receiptId: string,
  data: ReceiptSummary,
  correlationId?: string,
  sharedUserIds?: string[],
): ReceiptChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'receipt',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'receipt',
    operation,
    entityId: receiptId,
    budgetId,
    data,
  };
}

/**
 * Create receipt bulk change events, chunked at MAX_RECEIPT_IDS_PER_EVENT
 * summaries per event (plan 1 section 7.5 bulk tier). A 120-receipt detach
 * yields 3 events. Returns [] for an empty input; callers above the
 * excessive-tier threshold must not call this at all.
 */
export function createReceiptBulkEvents(
  userId: string,
  budgetId: string,
  summaries: ReceiptSummary[],
  correlationId?: string,
  sharedUserIds?: string[],
): ReceiptBulkChangeEvent[] {
  const events: ReceiptBulkChangeEvent[] = [];
  for (let i = 0; i < summaries.length; i += MAX_RECEIPT_IDS_PER_EVENT) {
    events.push({
      ...createBaseEvent(
        'receipt-bulk',
        'updated',
        userId,
        sharedUserIds,
        correlationId,
      ),
      eventType: 'receipt-bulk',
      operation: 'updated',
      budgetId,
      data: summaries.slice(i, i + MAX_RECEIPT_IDS_PER_EVENT),
    });
  }
  return events;
}

/**
 * Create a receipt batch event (excessive tier, plan 1 section 7.5; Plan 3).
 * `progress` is transient/lossy (throttled counts); `complete` is the
 * terminal refetch signal. Routed by budgetId to all members.
 */
export function createReceiptBatchEvent(
  operation: 'progress' | 'complete',
  userId: string,
  budgetId: string,
  data: ReceiptBatchProgress,
  correlationId?: string,
  sharedUserIds?: string[],
): ReceiptBatchChangeEvent {
  return {
    ...createBaseEvent(
      'receipt-batch',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'receipt-batch',
    operation,
    budgetId,
    data,
  };
}

/**
 * Create a receipt sync job event (slice S4). `progress` is transient
 * (phase only); `complete` is the terminal signal that makes clients refetch
 * the sync status. Routed by budgetId to all members.
 */
export function createReceiptSyncEvent(
  operation: 'progress' | 'complete',
  userId: string,
  budgetId: string,
  data: ReceiptSyncEventData,
  correlationId?: string,
  sharedUserIds?: string[],
): ReceiptSyncChangeEvent {
  return {
    ...createBaseEvent(
      'receipt-sync',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'receipt-sync',
    operation,
    budgetId,
    data,
  };
}

/**
 * Create a shopping list change event (plan section 10). Mirrors
 * createReceiptEvent: `userId` is the actor's Firebase UID, `sharedUserIds` the
 * budget's collaborator Firebase UIDs (from getBudgetUserIds), `data` a
 * complete version-stamped header.
 */
export function createShoppingListEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  listId: string,
  data: ShoppingListSummary,
  correlationId?: string,
  sharedUserIds?: string[],
): ShoppingListChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'shopping-list',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'shopping-list',
    operation,
    entityId: listId,
    budgetId,
    data,
  };
}

/**
 * Create a shopping list ITEM change event (plan section 10). `data` is the
 * complete version-stamped stored item (no per-viewer price, D8).
 */
export function createShoppingListItemEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  listId: string,
  itemId: string,
  data: ShoppingListItem,
  correlationId?: string,
  sharedUserIds?: string[],
): ShoppingListItemChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'shopping-list-item',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'shopping-list-item',
    operation,
    entityId: itemId,
    budgetId,
    listId,
    data,
  };
}

/**
 * Create a recipe change event (plan section 10). `data` is a complete
 * version-stamped recipe header; ingredients never travel over SSE (D8).
 */
export function createRecipeEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  recipeId: string,
  data: RecipeSummary,
  correlationId?: string,
  sharedUserIds?: string[],
): RecipeChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'recipe',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'recipe',
    operation,
    entityId: recipeId,
    budgetId,
    data,
  };
}

/**
 * Create a product -> budget Flow mapping change event (mapping plan Step 2).
 * `data` is the complete version-stamped mapping; on 'delete' it is the mapping
 * as it was just before removal so clients can reconcile by id.
 */
export function createProductMappingEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  mappingId: string,
  data: ProductFlowMapping,
  correlationId?: string,
  sharedUserIds?: string[],
): ProductMappingChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return {
    ...createBaseEvent(
      'product-mapping',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'product-mapping',
    operation,
    entityId: mappingId,
    budgetId,
    data,
  };
}
