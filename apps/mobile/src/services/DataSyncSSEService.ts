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
 * This service matches the backend implementation in apps/backend/src/routes/sse.ts
 * and apps/backend/src/services/sse-manager.ts
 */

import { auth } from '@/core/config/firebase-config';
import { getApiBaseUrl } from '@/config/api';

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
export function isBudgetChangeEvent(event: DataChangeEvent): event is BudgetChangeEvent {
  return event.eventType === 'budget';
}

export function isAccountChangeEvent(event: DataChangeEvent): event is AccountChangeEvent {
  return event.eventType === 'account';
}

export function isCategoryChangeEvent(event: DataChangeEvent): event is CategoryChangeEvent {
  return event.eventType === 'category';
}

export function isItemChangeEvent(event: DataChangeEvent): event is ItemChangeEvent {
  return event.eventType === 'item';
}

export function isItemEventChangeEvent(event: DataChangeEvent): event is ItemEventChangeEvent {
  return event.eventType === 'item-event';
}

export function isHistoryChangeEvent(event: DataChangeEvent): event is HistoryChangeEvent {
  return event.eventType === 'history';
}

export function isBulkChangeEvent(event: DataChangeEvent): event is BulkChangeEvent {
  return event.eventType === 'bulk';
}

export function isCompositeChangeEvent(event: DataChangeEvent): event is CompositeChangeEvent {
  return event.eventType === 'composite';
}

export function isSubscriptionChangeEvent(event: DataChangeEvent): event is SubscriptionChangeEvent {
  return event.eventType === 'subscription';
}

/**
 * DataSyncSSEService - Manages real-time data synchronization
 */
export class DataSyncSSEService {
  private eventSource: EventSource | null = null;
  private baseUrl: string;
  private listeners = new Map<string, Set<(data: any) => void>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private isConnecting = false;
  private connectionId: string | null = null;

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || getApiBaseUrl();
  }

  /**
   * Connect to the SSE endpoint
   */
  async connect(): Promise<void> {
    if (this.eventSource || this.isConnecting) {
      return;
    }

    try {
      this.isConnecting = true;

      const user = auth.currentUser;
      if (!user) {
        console.warn('No authenticated user, skipping SSE connection');
        return;
      }

      const token = await user.getIdToken();

      // Connect to the main /events endpoint (not /budgets)
      const url = new URL(`${this.baseUrl}/api/sse/events`);
      url.searchParams.append('token', token);

      console.log('Connecting to SSE endpoint:', url.toString());

      this.eventSource = new EventSource(url.toString());

      // Handle connection open
      this.eventSource.onopen = () => {
        console.log('SSE connection established');
        this.reconnectDelay = 1000; // Reset reconnect delay
        this.isConnecting = false;
      };

      // Handle errors and reconnection
      this.eventSource.onerror = (error) => {
        console.error('SSE connection error:', error);
        this.isConnecting = false;
        this.scheduleReconnect();
      };

      // Handle standard messages
      this.eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.handleMessage(data);
        } catch (error) {
          console.error('Failed to parse SSE message:', error, event.data);
        }
      };

      // Handle specific event types sent with event field
      this.setupEventListeners();

    } catch (error) {
      console.error('Failed to connect to SSE:', error);
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  /**
   * Setup listeners for specific event types
   */
  private setupEventListeners(): void {
    if (!this.eventSource) return;

    // System events
    this.eventSource.addEventListener('connected', (event) => {
      const data = JSON.parse(event.data);
      this.connectionId = data.connectionId;
      console.log('SSE connected with ID:', this.connectionId);
      this.notifyListeners('system.connected', data);
    });

    this.eventSource.addEventListener('heartbeat', () => {
      // Just acknowledge heartbeat, don't log to avoid spam
      this.notifyListeners('system.heartbeat', {});
    });

    this.eventSource.addEventListener('shutdown', (event) => {
      const data = JSON.parse(event.data);
      console.log('Server shutdown notification:', data.message);
      this.notifyListeners('system.shutdown', data);
      this.disconnect();
    });

    // Data change events
    const eventTypes: EventType[] = [
      'subscription', 'budget', 'account', 'category',
      'item', 'item-event', 'history', 'bulk', 'composite'
    ];

    eventTypes.forEach(eventType => {
      this.eventSource!.addEventListener(eventType, (event) => {
        try {
          const data = JSON.parse(event.data);
          this.handleDataChangeEvent(data);
        } catch (error) {
          console.error(`Failed to parse ${eventType} event:`, error);
        }
      });
    });
  }

  /**
   * Handle incoming messages
   */
  private handleMessage(data: any): void {
    // Handle system events
    if (data.type === 'connected' || data.type === 'heartbeat' || data.type === 'shutdown') {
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
    this.listeners.get(pattern)?.forEach(handler => {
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
    if (this.reconnectTimer) {
      return;
    }

    console.log(`Scheduling SSE reconnection in ${this.reconnectDelay}ms`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.reconnectDelay);

    // Exponential backoff
    this.reconnectDelay = Math.min(
      this.reconnectDelay * 2,
      this.maxReconnectDelay
    );
  }

  /**
   * Disconnect from SSE
   */
  disconnect(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
      this.connectionId = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.isConnecting = false;
    this.reconnectDelay = 1000; // Reset for next connection
  }

  /**
   * Check if connected
   */
  isConnected(): boolean {
    return this.eventSource !== null && this.eventSource.readyState === EventSource.OPEN;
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