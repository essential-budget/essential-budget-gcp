/**
 * Plaid Event Publisher
 *
 * Publishes Plaid events to Redis for SSE distribution.
 * Events are published to the 'data-changes' channel which the
 * SSEManager subscribes to for broadcasting to connected clients.
 */
import { redisService } from './redis';
import type { BaseChangeEvent, DataChangeEvent } from '../types/events';

/**
 * Plaid event types for SSE
 */
export type PlaidEventType =
  | 'plaid_transactions_fetched'
  | 'plaid_balance_updated'
  | 'plaid_item_updated'
  | 'plaid_item_deleted';

export interface PlaidTransactionsFetchedEvent extends BaseChangeEvent {
  eventType: 'plaid_transactions_fetched';
  operation: 'created';
  itemId: string;
  accountIds: string[];
  newTransactionCount: number;
}

export interface PlaidBalanceUpdatedEvent extends BaseChangeEvent {
  eventType: 'plaid_balance_updated';
  operation: 'updated';
  accountId: string;
  balance: number;
}

export interface PlaidItemUpdatedEvent extends BaseChangeEvent {
  eventType: 'plaid_item_updated';
  operation: 'updated';
  itemId: string;
  status: 'active' | 'requires_update' | 'disabled';
}

export interface PlaidItemDeletedEvent extends BaseChangeEvent {
  eventType: 'plaid_item_deleted';
  operation: 'deleted';
  itemId: string;
}

export type PlaidEvent =
  | PlaidTransactionsFetchedEvent
  | PlaidBalanceUpdatedEvent
  | PlaidItemUpdatedEvent
  | PlaidItemDeletedEvent;

/**
 * Publishes a complete Plaid event to Redis for SSE distribution.
 * Use the helper functions (createPlaid*Event) to create events,
 * then pass them to this function.
 *
 * @param event - A complete PlaidEvent (with userId and timestamp set)
 */
export async function publishPlaidEvent(event: PlaidEvent): Promise<void> {
  await redisService.publish('data-changes', event as DataChangeEvent);
}

/**
 * Helper to create a plaid_item_updated event
 */
export function createPlaidItemUpdatedEvent(
  firebaseUid: string,
  itemId: string,
  status: 'active' | 'requires_update' | 'disabled',
  correlationId?: string,
): PlaidItemUpdatedEvent {
  return {
    eventType: 'plaid_item_updated',
    operation: 'updated',
    userId: firebaseUid,
    itemId,
    status,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}

/**
 * Helper to create a plaid_item_deleted event
 */
export function createPlaidItemDeletedEvent(
  firebaseUid: string,
  itemId: string,
  correlationId?: string,
): PlaidItemDeletedEvent {
  return {
    eventType: 'plaid_item_deleted',
    operation: 'deleted',
    userId: firebaseUid,
    itemId,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}

/**
 * Helper to create a plaid_transactions_fetched event
 */
export function createPlaidTransactionsFetchedEvent(
  firebaseUid: string,
  itemId: string,
  accountIds: string[],
  newTransactionCount: number,
  correlationId?: string,
): PlaidTransactionsFetchedEvent {
  return {
    eventType: 'plaid_transactions_fetched',
    operation: 'created',
    userId: firebaseUid,
    itemId,
    accountIds,
    newTransactionCount,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}

/**
 * Helper to create a plaid_balance_updated event
 */
export function createPlaidBalanceUpdatedEvent(
  firebaseUid: string,
  accountId: string,
  balance: number,
  correlationId?: string,
): PlaidBalanceUpdatedEvent {
  return {
    eventType: 'plaid_balance_updated',
    operation: 'updated',
    userId: firebaseUid,
    accountId,
    balance,
    timestamp: new Date().toISOString(),
    correlationId,
  };
}
