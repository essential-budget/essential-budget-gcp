/**
 * Event System Type Definitions
 *
 * This file contains the discriminated union types for the SSE event system.
 * All events flow through a single Pub/Sub topic and are routed based on their type.
 */

import type {
  Budget,
  ItemTopic,
  ItemEventChange,
  Account,
  Category,
  HistoryItem,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  Theme,
  IconSet,
  Notification,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { CreditBalance } from '@my-eb-app/shared';

// Import Subscription from backend repository
import type { Subscription } from '../repositories/subscription.repository';

/**
 * Single topic for all entity changes
 */
export const DATA_CHANGES_TOPIC = 'data-changes';

/**
 * Base event structure with discriminator
 */
export interface BaseChangeEvent {
  eventType:
    | 'subscription'
    | 'budget'
    | 'account'
    | 'category'
    | 'item'
    | 'item-event'
    | 'history'
    | 'bulk'
    | 'composite'
    | 'ai-quota'
    | 'theme'
    | 'icon-set'
    | 'icon-generation-progress'
    | 'notification'
    | 'app-update'
    | 'credit-balance'
    | 'plaid_transactions_fetched'
    | 'plaid_item_updated'
    | 'plaid_item_deleted'
    | 'user:disabled';
  operation: 'created' | 'updated' | 'deleted' | 'progress';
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
 * Account change event
 */
export interface AccountChangeEvent extends BaseChangeEvent {
  eventType: 'account';
  entityId: string;
  budgetId: string;
  data: Account;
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
 * Item change event
 *
 * CRITICAL: data MUST be a complete Item object including full category and account objects.
 */
export interface ItemChangeEvent extends BaseChangeEvent {
  eventType: 'item';
  entityId: string;
  budgetId: string;
  data: ItemTopic; // Must include full category and account objects
}

/**
 * Item Event change event
 * Represents changes to ItemEventChange records (persistent modifications to scheduled events)
 */
export interface ItemEventChangeEvent extends BaseChangeEvent {
  eventType: 'item-event';
  entityId: string;
  budgetId: string;
  itemId: string;
  data: ItemEventChange;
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
    entityType: 'item' | 'item-event' | 'budget' | 'account' | 'category';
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
 * - Items: MUST include full category and account objects (use itemRepository.findById())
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
    items?: string[]; // Item IDs that were updated
    itemEvents?: string[]; // Item Event IDs affected
    history?: string[]; // History entries created
    accounts?: string[]; // Account IDs affected
    categories?: string[]; // Category IDs affected
    changeRecords?: string[]; // Change records deleted
  };
  // CRITICAL: Must contain COMPLETE entity objects with all nested references populated
  // See documentation above for detailed requirements
  data?: {
    budgets?: unknown[];
    items?: unknown[]; // Must include full category/account objects
    itemEvents?: unknown[];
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
 * Notification change event
 * Sent when a notification is created for a user
 * Used for real-time notification delivery (budget invites, updates, etc.)
 */
export interface NotificationChangeEvent extends BaseChangeEvent {
  eventType: 'notification';
  operation: 'created';
  data: {
    notification: Notification;
  };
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
  | ItemChangeEvent
  | ItemEventChangeEvent
  | HistoryChangeEvent
  | BulkChangeEvent
  | CompositeChangeEvent
  | AiQuotaChangeEvent
  | ThemeChangeEvent
  | IconSetChangeEvent
  | IconGenerationProgressEvent
  | NotificationChangeEvent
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

export function isItemChangeEvent(
  event: DataChangeEvent,
): event is ItemChangeEvent {
  return event.eventType === 'item';
}

export function isItemEventChangeEvent(
  event: DataChangeEvent,
): event is ItemEventChangeEvent {
  return event.eventType === 'item-event';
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

export function createItemChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  data: ItemTopic,
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): ItemChangeEvent {
  return {
    ...createBaseEvent('item', operation, userId, sharedUserIds, correlationId),
    eventType: 'item',
    entityId,
    budgetId,
    data,
  };
}

export function createItemEventChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  itemId: string,
  data: ItemEventChange,
  userId?: string,
  sharedUserIds?: string[],
  correlationId?: string,
): ItemEventChangeEvent {
  return {
    ...createBaseEvent(
      'item-event',
      operation,
      userId,
      sharedUserIds,
      correlationId,
    ),
    eventType: 'item-event',
    entityId,
    budgetId,
    itemId,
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
 * Helper function to create an item change event
 */
export function createItemEvent(
  action: 'create' | 'update' | 'delete',
  userId: string,
  budgetId: string,
  itemId: string,
  data: ItemTopic,
  correlationId?: string,
  sharedUserIds?: string[],
): ItemChangeEvent {
  const operation: BaseChangeEvent['operation'] =
    action === 'create'
      ? 'created'
      : action === 'update'
        ? 'updated'
        : 'deleted';

  return createItemChangeEvent(
    operation,
    itemId,
    budgetId,
    data || ({} as ItemTopic),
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
        entity.entityType === 'item'
          ? 'items'
          : entity.entityType === 'history'
            ? 'history'
            : entity.entityType === 'account'
              ? 'accounts'
              : entity.entityType === 'category'
                ? 'categories'
                : entity.entityType === 'item-event'
                  ? 'itemEvents'
                  : 'items';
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

  // Create a valid context object
  const context: CompositeChangeEvent['context'] = {
    action:
      operation === 'itemResolved'
        ? 'resolve-event'
        : operation === 'itemDeleted'
          ? 'delete-event'
          : operation === 'historyUndone'
            ? 'batch-resolve'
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
export function createRepositoryItemEventChangeEvent(
  operation: BaseChangeEvent['operation'],
  entityId: string,
  budgetId: string,
  itemId: string,
  data: ItemEventChange,
  correlationId?: string,
): ItemEventChangeEvent {
  return {
    ...createBaseEvent(
      'item-event',
      operation,
      undefined,
      undefined,
      correlationId,
    ),
    eventType: 'item-event',
    entityId,
    budgetId,
    itemId,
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
): NotificationChangeEvent {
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
