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
    | 'composite';
  operation: 'created' | 'updated' | 'deleted';
  userId?: string; // User who triggered the event (for routing when available)
  sharedUserIds?: string[]; // Users with shared access (for budget sharing)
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
 */
export interface ItemChangeEvent extends BaseChangeEvent {
  eventType: 'item';
  entityId: string;
  budgetId: string;
  data: ItemTopic;
}

/**
 * Item Event change event
 * Represents changes to ItemEventChange records (persistent modifications to scheduled item occurrences)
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
 */
export interface BulkChangeEvent extends BaseChangeEvent {
  eventType: 'bulk';
  operation: 'updated';
  budgetId?: string;
  changes: Array<{
    entityType: 'item' | 'item-event' | 'budget' | 'account' | 'category';
    entityId: string;
    data: unknown; // The updated entity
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
  // Actual entity data included in the event to avoid additional fetches
  // CRITICAL for scalability: prevents N clients from making M requests each
  data?: {
    budgets?: unknown[];
    items?: unknown[];
    itemEvents?: unknown[];
    history?: unknown[];
    accounts?: unknown[];
    categories?: unknown[];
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
  | CompositeChangeEvent;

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
    ...createBaseEvent('account', operation, userId, sharedUserIds, correlationId),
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
    ...createBaseEvent('category', operation, userId, sharedUserIds, correlationId),
    eventType: 'category',
    entityId: categoryId,
    entityType: 'category',
    budgetId,
    data,
  } as DataChangeEvent;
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
                : 'items';
      if (!formattedEntities[key]) {
        formattedEntities[key] = [];
      }
      formattedEntities[key]!.push(entity.entityId);
    }
  } else {
    Object.assign(formattedEntities, affectedEntities);
  }

  const validOperation = ['created', 'updated', 'deleted'].includes(operation)
    ? (operation as BaseChangeEvent['operation'])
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
      undefined, // sharedUserIds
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
