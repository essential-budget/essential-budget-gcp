/**
 * Data Sync SSE Service
 *
 * Handles real-time data synchronization via Server-Sent Events (SSE).
 * Connects to the backend SSE endpoint to receive real-time updates for:
 * - Budgets
 * - Accounts
 * - Categories
 * - Items
 * - Item Events
 * - History
 * - Subscriptions
 *
 * Uses @microsoft/fetch-event-source for enterprise-grade SSE with Authorization header support.
 * This service matches the backend implementation in apps/backend/src/routes/sse.ts
 * and apps/backend/src/services/sse-manager.ts
 */

import { auth } from '@/core/config/firebase-config';
import { getApiBaseUrl } from '@/config/api';
import {
  fetchEventSource,
  EventSourceMessage,
} from '@microsoft/fetch-event-source';

/**
 * Event types that match backend DataChangeEvent discriminated union
 */
export type EventType =
  | 'subscription'
  | 'budget'
  | 'account'
  | 'category'
  | 'item'
  | 'item-event'
  | 'history'
  | 'bulk'
  | 'composite';

/**
 * Operation types for data changes
 */
export type OperationType = 'created' | 'updated' | 'deleted';

/**
 * Base structure for all data change events
 */
export interface DataChangeEvent {
  eventType: EventType;
  operation: OperationType;
  entityId?: string;
  timestamp: string;
  correlationId?: string;
  data?: any; // The actual entity data
}

/**
 * Budget change event
 */
export interface BudgetChangeEvent extends DataChangeEvent {
  eventType: 'budget';
  entityId: string;
  data: any; // Budget data
}

/**
 * Account change event
 */
export interface AccountChangeEvent extends DataChangeEvent {
  eventType: 'account';
  entityId: string;
  budgetId: string;
  data: any; // Account data
}

/**
 * Category change event
 */
export interface CategoryChangeEvent extends DataChangeEvent {
  eventType: 'category';
  entityId: string;
  budgetId: string;
  data: any; // Category data
}

/**
 * Item change event
 */
export interface ItemChangeEvent extends DataChangeEvent {
  eventType: 'item';
  entityId: string;
  budgetId: string;
  data: any; // Item data
}

/**
 * Item Event change event
 */
export interface ItemEventChangeEvent extends DataChangeEvent {
  eventType: 'item-event';
  entityId: string;
  budgetId: string;
  itemId: string;
  data: any; // ItemEvent data
}

/**
 * History change event
 */
export interface HistoryChangeEvent extends DataChangeEvent {
  eventType: 'history';
  entityId: string;
  budgetId: string;
  data: any; // HistoryItem data
}

/**
 * Bulk change event for multiple related changes
 */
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

/**
 * Composite event for operations affecting multiple entity types
 */
export interface CompositeChangeEvent extends DataChangeEvent {
  eventType: 'composite';
  budgetId?: string;
  affectedEntities: {
    budgets?: string[];
    items?: string[];
    itemEvents?: string[];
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

/**
 * Subscription change event
 */
export interface SubscriptionChangeEvent extends DataChangeEvent {
  eventType: 'subscription';
  entityId: string;
  data: any; // Subscription data
}

/**
 * System events from SSE connection
 */
export interface SystemEvent {
  type: 'connected' | 'heartbeat' | 'shutdown';
  timestamp?: string;
  connectionId?: string;
  message?: string;
}

/**
 * Type guards for event types
 */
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

export function isSubscriptionChangeEvent(
  event: DataChangeEvent,
): event is SubscriptionChangeEvent {
  return event.eventType === 'subscription';
}

/**
 * DataSyncSSEService - Manages real-time data synchronization
 */
export class DataSyncSSEService {
  private abortController: AbortController | null = null;
  private baseUrl: string;
  private listeners = new Map<string, Set<(data: any) => void>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private isConnecting = false;
  private connectionId: string | null = null;
  private isConnectedFlag = false;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10; // Stop after 10 failed attempts

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || getApiBaseUrl();

    // Listen for online/offline events
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log(
          '!!! [SSE] Browser back online, attempting to reconnect...',
        );
        this.reconnectAttempts = 0; // Reset attempts when back online
        this.reconnectDelay = 1000; // Reset delay
        if (!this.isConnected() && !this.isConnecting) {
          this.connect();
        }
      });

      window.addEventListener('offline', () => {
        console.log('!!! [SSE] Browser offline, disconnecting SSE');
        this.disconnect();
      });
    }
  }

  /**
   * Get user's timezone using browser API
   */
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  /**
   * Connect to the SSE endpoint using fetch-event-source with Authorization header
   */
  async connect(): Promise<void> {
    // console.log('!!! [SSE] connect() called, isConnecting:', this.isConnecting, 'connected:', this.isConnectedFlag);

    if (this.abortController || this.isConnecting) {
      // console.log('!!! [SSE] Already connected or connecting, skipping');
      return;
    }

    try {
      this.isConnecting = true;
      console.log('!!! [SSE] Starting connection process...');

      const user = auth.currentUser;
      if (!user) {
        // console.warn('!!! [SSE] No authenticated user, skipping SSE connection');
        this.isConnecting = false;
        return;
      }

      // console.log('!!! [SSE] Getting Firebase ID token...');
      const token = await user.getIdToken();
      // console.log('!!! [SSE] Token obtained, length:', token.length);

      // Create abort controller for this connection
      this.abortController = new AbortController();

      const url = `${this.baseUrl}/api/sse/events`;
      console.log('!!! [SSE] Connecting to SSE endpoint:', url);

      // Use fetchEventSource with Authorization header
      // Note: fetchEventSource returns a Promise that doesn't resolve until connection closes
      // So we need to set flags in onopen, not after await
      fetchEventSource(url, {
        signal: this.abortController.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Timezone': this.getUserTimezone(),
        },

        onopen: (response) => {
          if (response.ok) {
            console.log(
              '!!! [SSE] DataSyncSSEService: connection established successfully',
            );
            // Set flags here since fetchEventSource won't resolve until connection closes
            this.isConnectedFlag = true;
            this.isConnecting = false;
            this.reconnectDelay = 1000;
            this.reconnectAttempts = 0;
            return Promise.resolve(); // Connection successful
          } else if (
            response.status >= 400 &&
            response.status < 500 &&
            response.status !== 429
          ) {
            // Client error (auth failure, etc.) - don't retry
            console.error('!!! [SSE] Client error, status:', response.status);
            throw new Error(`SSE connection failed: ${response.status}`);
          } else {
            // Server error or rate limit - will retry
            console.error(
              '!!! [SSE] Server error, will retry. Status:',
              response.status,
            );
            throw new Error(`SSE server error: ${response.status}`);
          }
        },

        onmessage: (msg: EventSourceMessage) => {
          try {
            // Skip empty messages (like heartbeats)
            if (!msg.data || msg.data.trim() === '') {
              return;
            }

            const data = JSON.parse(msg.data);

            // Handle based on event type
            if (msg.event) {
              this.handleEventMessage(msg.event, data);
            } else {
              this.handleMessage(data);
            }
          } catch (error) {
            console.error(
              '!!! [SSE] Failed to parse message:',
              error,
              'data:',
              msg.data,
            );
          }
        },

        onerror: (err) => {
          console.error('!!! [SSE] Connection error occurred:', err);
          // fetchEventSource will automatically retry with exponential backoff
          // We can throw to stop retrying, or just log and let it retry
          throw err; // This will trigger reconnection via scheduleReconnect
        },

        onclose: () => {
          console.log('!!! [SSE] Connection closed by server');
          // Will trigger reconnection
        },

        // Custom retry logic
        openWhenHidden: true, // Keep connection open when tab is hidden
      }).catch((error) => {
        console.error('!!! [SSE] fetchEventSource error:', error);
        this.isConnectedFlag = false;
        this.isConnecting = false;
        this.abortController = null;
        this.scheduleReconnect();
      });

      // fetchEventSource promise doesn't resolve until connection closes
      // Flags are set in onopen callback above
    } catch (error) {
      console.error('!!! [SSE] Failed to connect to SSE:', error);
      this.isConnectedFlag = false;
      this.isConnecting = false;
      this.abortController = null;
      this.scheduleReconnect();
    }
  }

  /**
   * Handle messages that come with an event type
   */
  private handleEventMessage(eventType: string, data: any): void {
    // Handle system events
    if (eventType === 'connected') {
      this.connectionId = data.connectionId;
      console.log(
        '!!! [SSE] DataSyncSSEService: connected with ID:',
        this.connectionId,
      );
      this.notifyListeners('system.connected', data);
      return;
    }

    if (eventType === 'heartbeat') {
      // Just acknowledge heartbeat, don't log to avoid spam
      this.notifyListeners('system.heartbeat', {});
      return;
    }

    if (eventType === 'shutdown') {
      console.log('!!! [SSE] Server shutdown notification:', data.message);
      this.notifyListeners('system.shutdown', data);
      this.disconnect();
      return;
    }

    // Handle data change events
    const dataEventTypes = [
      'subscription',
      'budget',
      'account',
      'category',
      'item',
      'item-event',
      'history',
      'bulk',
      'composite',
    ];
    if (dataEventTypes.includes(eventType)) {
      this.handleDataChangeEvent(data);
    }
  }

  /**
   * Handle incoming messages
   */
  private handleMessage(data: any): void {
    // Handle system events
    if (
      data.type === 'connected' ||
      data.type === 'heartbeat' ||
      data.type === 'shutdown'
    ) {
      this.handleSystemEvent(data as SystemEvent);
      return;
    }

    // Handle data change events
    if (data.eventType) {
      this.handleDataChangeEvent(data as DataChangeEvent);
    }
  }

  /**
   * Handle system events
   */
  private handleSystemEvent(event: SystemEvent): void {
    switch (event.type) {
      case 'connected':
        this.connectionId = event.connectionId || null;
        console.log('SSE connection established:', this.connectionId);
        break;
      case 'shutdown':
        console.log('Server shutting down:', event.message);
        this.disconnect();
        break;
      // heartbeat is silent
    }

    this.notifyListeners(`system.${event.type}`, event);
  }

  /**
   * Handle data change events
   */
  private handleDataChangeEvent(event: DataChangeEvent): void {
    console.log(
      '!!! [SSE] DataSyncSSEService: received event:',
      event.eventType,
      event.operation,
      event,
    );

    // Notify general listeners for this event type
    this.notifyListeners(event.eventType, event);

    // Notify specific listeners for this operation
    this.notifyListeners(`${event.eventType}.${event.operation}`, event);

    // For events with entityId, notify entity-specific listeners
    if (event.entityId) {
      this.notifyListeners(`${event.eventType}.${event.entityId}`, event);
    }

    // For budget-related events, also notify budget-specific listeners
    if ('budgetId' in event && (event as any).budgetId) {
      const budgetId = (event as any).budgetId;
      this.notifyListeners(`budget.${budgetId}.${event.eventType}`, event);
    }
  }

  /**
   * Subscribe to events
   *
   * @param pattern - Event pattern to subscribe to. Examples:
   *   - 'budget' - All budget events
   *   - 'budget.created' - Only budget creation events
   *   - 'budget.123' - All events for budget with ID 123
   *   - 'budget.123.item' - Item events for budget 123
   *   - 'system.connected' - System connection events
   */
  subscribe(pattern: string, handler: (data: any) => void): () => void {
    if (!this.listeners.has(pattern)) {
      this.listeners.set(pattern, new Set());
    }
    this.listeners.get(pattern)!.add(handler);

    // Return unsubscribe function
    return () => this.unsubscribe(pattern, handler);
  }

  /**
   * Unsubscribe from events
   */
  unsubscribe(pattern: string, handler: (data: any) => void): void {
    this.listeners.get(pattern)?.delete(handler);

    // Clean up empty sets
    if (this.listeners.get(pattern)?.size === 0) {
      this.listeners.delete(pattern);
    }
  }

  /**
   * Notify all listeners for a pattern
   */
  private notifyListeners(pattern: string, data: any): void {
    this.listeners.get(pattern)?.forEach((handler) => {
      try {
        handler(data);
      } catch (error) {
        console.error(`Error in SSE listener for ${pattern}:`, error);
      }
    });
  }

  /**
   * Schedule reconnection with exponential backoff
   */
  private scheduleReconnect(): void {
    // Clean up any existing connection first
    if (this.abortController) {
      console.log('!!! [SSE] Cleaning up existing connection before reconnect');
      this.abortController.abort();
      this.abortController = null;
      this.connectionId = null;
    }

    if (this.reconnectTimer) {
      console.log('!!! [SSE] Reconnect already scheduled, skipping');
      return;
    }

    // Check if offline
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      console.log('!!! [SSE] Browser offline, will reconnect when back online');
      return;
    }

    // Check max attempts
    this.reconnectAttempts++;
    if (this.reconnectAttempts > this.maxReconnectAttempts) {
      console.error(
        `!!! [SSE] Max reconnection attempts (${this.maxReconnectAttempts}) exceeded. Stopping reconnection. Reload page or wait for online event.`,
      );
      return;
    }

    console.log(
      `!!! [SSE] Scheduling reconnection attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${this.reconnectDelay}ms`,
    );

    this.reconnectTimer = setTimeout(() => {
      console.log(
        '!!! [SSE] Reconnect timer fired, attempting to reconnect...',
      );
      this.reconnectTimer = null;
      this.connect();
    }, this.reconnectDelay);

    // Exponential backoff
    this.reconnectDelay = Math.min(
      this.reconnectDelay * 2,
      this.maxReconnectDelay,
    );
  }

  /**
   * Disconnect from SSE
   */
  disconnect(): void {
    console.log('!!! [SSE] Disconnecting...');

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
      this.connectionId = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.isConnectedFlag = false;
    this.isConnecting = false;
    this.reconnectDelay = 1000; // Reset for next connection
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.isConnectedFlag && this.abortController !== null;
  }

  /**
   * Get connection ID
   */
  getConnectionId(): string | null {
    return this.connectionId;
  }

  /**
   * Clear all listeners
   */
  clearListeners(): void {
    this.listeners.clear();
  }
}

// Export singleton instance
export const dataSyncSSE = new DataSyncSSEService();
