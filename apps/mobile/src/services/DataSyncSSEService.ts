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
import { generateCorrelationId } from '@/services/api/fetchWithAuth';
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
  | 'composite'
  | 'ai-quota'
  | 'icon-generation-progress'
  | 'notification'
  | 'app-update';

/**
 * Operation types for data changes
 */
export type OperationType = 'created' | 'updated' | 'deleted' | 'progress';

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
 * AI Quota change event
 */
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

/**
 * Icon generation step types
 */
export type IconGenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion';

/**
 * Icon generation progress event - sent during AI icon generation
 */
export interface IconGenerationProgressEvent extends DataChangeEvent {
  eventType: 'icon-generation-progress';
  operation: 'progress';
  iconSetId: string;
  iconKey: string;
  step: IconGenerationStep;
  status: 'complete';
}

/**
 * App update event - sent to ALL connected users when a new app version is deployed
 */
export interface AppUpdateChangeEvent extends DataChangeEvent {
  eventType: 'app-update';
  operation: 'created';
  data: {
    version: string;
    releaseNotes?: string | null;
  };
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
  private disconnectReason: 'user-action' | 'tab-hidden' | 'inactivity' | 'error' | null = null;
  private disconnectedSince: Date | null = null;
  private connectionState: 'connected' | 'reconnecting-silent' | 'reconnecting-notify' = 'connected';
  private readonly TOAST_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes

  constructor(baseUrl?: string) {
    this.baseUrl = baseUrl || getApiBaseUrl();
    // Note: online/offline event handling is now managed by useAppLifecycle hook
    // to centralize all connection lifecycle management in one place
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
    // Atomic guard - set flag immediately to prevent race conditions
    if (this.abortController || this.isConnecting) {
      return;
    }

    // Skip connection if page is hidden (e.g., Safari bfcache resume)
    // The visibility change handler will connect when page becomes visible
    if (typeof document !== 'undefined' && document.hidden) {
      console.log('[SSE] Page hidden, skipping connection (will connect on visibility)');
      return;
    }

    this.isConnecting = true;

    try {
      console.log('!!! [SSE] Starting connection process...');

      const user = auth.currentUser;
      if (!user) {
        this.isConnecting = false;
        return;
      }

      const token = await user.getIdToken();

      // Create abort controller for this connection
      // Store reference to detect stale error handlers from previous connections
      const currentAbortController = new AbortController();
      this.abortController = currentAbortController;

      const url = `${this.baseUrl}/api/sse/stream`;
      console.log('!!! [SSE] Connecting to SSE endpoint:', url);

      // Use fetchEventSource with Authorization header
      // Note: fetchEventSource returns a Promise that doesn't resolve until connection closes
      // So we need to set flags in onopen, not after await
      const correlationId = generateCorrelationId();
      fetchEventSource(url, {
        signal: currentAbortController.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Correlation-ID': correlationId,
          'X-Timezone': this.getUserTimezone(),
        },

        onopen: (response) => {
          // Guard: If abort was called while waiting for response, ignore this callback
          // This prevents a race where disconnect() is called right as the connection succeeds
          if (currentAbortController.signal.aborted) {
            console.log('!!! [SSE] Connection aborted before onopen completed, ignoring');
            throw new Error('Connection aborted during handshake');
          }

          if (response.ok) {
            console.log(
              '!!! [SSE] DataSyncSSEService: connection established successfully',
            );
            // Set flags here since fetchEventSource won't resolve until connection closes
            this.isConnectedFlag = true;
            this.isConnecting = false;
            this.reconnectDelay = 1000;
            this.reconnectAttempts = 0;
            this.disconnectReason = null; // Clear disconnect reason
            this.disconnectedSince = null; // Clear disconnection timestamp
            this.connectionState = 'connected';

            // Emit connection state change (will auto-dismiss toast if shown)
            this.notifyListeners('system.connection-state', {
              state: 'connected',
              disconnectedSince: null,
              attemptCount: 0,
            });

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
          console.log('!!! [SSE] onmessage received:', { event: msg.event, id: msg.id, data: msg.data?.substring(0, 100) });
          try {
            // Skip heartbeats - they're expected keepalives
            if (msg.event === 'heartbeat') {
              return;
            }

            // Skip empty messages
            if (!msg.data || msg.data.trim() === '') {
              console.log('!!! [SSE] Skipping empty message');
              return;
            }

            const data = JSON.parse(msg.data);
            console.log('!!! [SSE] Parsed message data:', JSON.stringify(data, null, 2));

            // Handle based on event type
            if (msg.event) {
              console.log('!!! [SSE] Has event type, calling handleEventMessage:', msg.event);
              this.handleEventMessage(msg.event, data);
            } else {
              console.log('!!! [SSE] No event type, calling handleMessage');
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
          // Only silence errors for intentional aborts (when we called disconnect())
          const isIntentionalAbort = currentAbortController.signal.aborted;

          if (!isIntentionalAbort) {
            // Detect common transient errors that don't need scary error logging:
            // - "network error": Chrome/Firefox network failure
            // - "Load failed": Safari's generic network/fetch error
            const errorMessage = err instanceof Error ? err.message : String(err);
            const isTransientNetworkError = err instanceof TypeError &&
              (errorMessage === 'network error' || errorMessage === 'Load failed');

            if (isTransientNetworkError) {
              console.warn('[SSE] Network error, will retry:', errorMessage);
            } else {
              console.error('[SSE] Connection error:', err);
            }
          }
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
        // CRITICAL: Check if this error is from the current connection or a stale one
        // When disconnect() is called and then connect() is called immediately,
        // the old connection's .catch() can fire AFTER the new connection is established,
        // which would incorrectly clobber the new connection's state.
        const isStaleConnection = this.abortController !== currentAbortController;
        if (isStaleConnection) {
          console.log('!!! [SSE] Ignoring error from stale connection (new connection already exists)');
          return;
        }

        // Check if this was an intentional abort (from disconnect())
        const isIntentionalAbort = error?.name === 'AbortError' ||
          (error instanceof DOMException && error.name === 'AbortError') ||
          currentAbortController.signal.aborted;

        if (isIntentionalAbort) {
          // Silently ignore - this is expected during intentional disconnect
          return;
        }

        // Log transient network errors as warnings, other errors as errors
        const errorMessage = error instanceof Error ? error.message : String(error);
        const isTransientNetworkError = error instanceof TypeError &&
          (errorMessage === 'network error' || errorMessage === 'Load failed');

        if (isTransientNetworkError) {
          console.warn('[SSE] Network error, will retry:', errorMessage);
        } else {
          console.error('[SSE] Connection error:', error);
        }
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
   *
   * Note: System events (connected, heartbeat, shutdown) are sent by the backend
   * with `type` in the payload but without `eventType`, so the SSE event name
   * falls back to 'message'. We check both the SSE event name AND data.type
   * to handle system events correctly.
   */
  private handleEventMessage(eventType: string, data: any): void {
    // Handle system events - check both SSE event name and data.type
    // Backend sends system events with type:'connected' but SSE event name 'message'
    if (eventType === 'connected' || data.type === 'connected') {
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log('[SSE] RECEIVED SYSTEM EVENT: CONNECTED');
      console.log('[SSE] Connection ID:', data.connectionId || 'N/A');
      console.log('[SSE] Full Event (JSON):');
      console.log(JSON.stringify({ type: 'connected', ...data }, null, 2));
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

      this.connectionId = data.connectionId;
      this.notifyListeners('system.connected', data);
      return;
    }

    if (eventType === 'heartbeat' || data.type === 'heartbeat') {
      // Log heartbeat with minimal output to avoid spam
      console.log('[SSE] Heartbeat received');
      this.notifyListeners('system.heartbeat', {});
      return;
    }

    if (eventType === 'shutdown' || data.type === 'shutdown') {
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log('[SSE] RECEIVED SYSTEM EVENT: SHUTDOWN');
      console.log('[SSE] Message:', data.message || 'N/A');
      console.log('[SSE] Full Event (JSON):');
      console.log(JSON.stringify({ type: 'shutdown', ...data }, null, 2));
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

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
      'custom-icon',
      'bulk',
      'composite',
      'ai-quota',
      'icon-generation-progress',
      'notification',
      'app-update',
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
    // Log system events with visual separator (except heartbeat to avoid spam)
    if (event.type !== 'heartbeat') {
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
      console.log(`[SSE] RECEIVED SYSTEM EVENT: ${event.type.toUpperCase()}`);
      console.log('[SSE] Timestamp:', event.timestamp || 'N/A');
      if (event.connectionId) {
        console.log('[SSE] Connection ID:', event.connectionId);
      }
      if (event.message) {
        console.log('[SSE] Message:', event.message);
      }
      console.log('[SSE] Full Event (JSON):');
      console.log(JSON.stringify(event, null, 2));
      console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    } else {
      // Log heartbeat with minimal output to avoid spam
      console.log('[SSE] Heartbeat received');
    }

    switch (event.type) {
      case 'connected':
        this.connectionId = event.connectionId || null;
        break;
      case 'shutdown':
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
    // Log complete SSE message as JSON
    console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('[SSE] RECEIVED DATA CHANGE EVENT');
    console.log('[SSE] Event Type:', event.eventType);
    console.log('[SSE] Operation:', event.operation);
    console.log('[SSE] Entity ID:', event.entityId || 'N/A');
    console.log('[SSE] Timestamp:', event.timestamp);
    console.log('[SSE] Correlation ID:', event.correlationId || 'N/A');
    console.log('[SSE] Full Event (JSON):');
    console.log(JSON.stringify(event, null, 2));
    console.log('[SSE] ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    // Notify general listeners for this event type
    console.log(`[SSE] Notifying listeners for pattern: ${event.eventType}`);
    this.notifyListeners(event.eventType, event);

    // Notify specific listeners for this operation
    console.log(`[SSE] Notifying listeners for pattern: ${event.eventType}.${event.operation}`);
    this.notifyListeners(`${event.eventType}.${event.operation}`, event);

    // For events with entityId, notify entity-specific listeners
    if (event.entityId) {
      console.log(`[SSE] Notifying listeners for pattern: ${event.eventType}.${event.entityId}`);
      this.notifyListeners(`${event.eventType}.${event.entityId}`, event);
    }

    // For budget-related events, also notify budget-specific listeners
    if ('budgetId' in event && (event as any).budgetId) {
      const budgetId = (event as any).budgetId;
      console.log(`[SSE] Notifying listeners for pattern: budget.${budgetId}.${event.eventType}`);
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
    const handlers = this.listeners.get(pattern);
    if (handlers && handlers.size > 0) {
      console.log(`!!! [SSE] Found ${handlers.size} handler(s) for pattern: ${pattern}`);
      handlers.forEach((handler) => {
        try {
          handler(data);
        } catch (error) {
          console.error(`Error in SSE listener for ${pattern}:`, error);
        }
      });
    } else {
      console.log(`!!! [SSE] No handlers registered for pattern: ${pattern}`);
    }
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
      console.log('[SSE] Browser offline, will reconnect when back online');
      return;
    }

    // Check if page is hidden (Safari bfcache, tab in background)
    // The visibility change handler will reconnect when page becomes visible
    if (typeof document !== 'undefined' && document.hidden) {
      console.log('[SSE] Page hidden, will reconnect when visible');
      return;
    }

    // Track when disconnection started
    if (!this.disconnectedSince) {
      this.disconnectedSince = new Date();
    }

    const disconnectedDuration = Date.now() - this.disconnectedSince.getTime();

    // Track reconnection attempts for logging
    this.reconnectAttempts++;

    // Don't show toast if disconnect was intentional (tab hidden or inactivity)
    const intentionalDisconnect = ['tab-hidden', 'inactivity'].includes(this.disconnectReason || '');

    if (!intentionalDisconnect && disconnectedDuration > this.TOAST_THRESHOLD_MS) {
      this.connectionState = 'reconnecting-notify';
      this.notifyListeners('system.connection-state', {
        state: this.connectionState,
        disconnectedSince: this.disconnectedSince,
        attemptCount: this.reconnectAttempts,
      });
    } else {
      this.connectionState = 'reconnecting-silent';
    }

    // Calculate delay with jitter (±30%) to prevent thundering herd
    // When many clients reconnect simultaneously, jitter spreads the load
    const jitter = 0.7 + (Math.random() * 0.6); // 0.7 to 1.3
    const jitteredDelay = Math.floor(this.reconnectDelay * jitter);

    console.log(
      `!!! [SSE] Scheduling reconnection attempt ${this.reconnectAttempts} in ${jitteredDelay}ms (base: ${this.reconnectDelay}ms, reason: ${this.disconnectReason})`,
    );

    this.reconnectTimer = setTimeout(() => {
      console.log(
        '!!! [SSE] Reconnect timer fired, attempting to reconnect...',
      );
      this.reconnectTimer = null;
      this.connect();
    }, jitteredDelay);

    // Exponential backoff for base delay (before jitter)
    this.reconnectDelay = Math.min(
      this.reconnectDelay * 2,
      this.maxReconnectDelay,
    );
  }

  /**
   * Disconnect from SSE
   */
  disconnect(reason: 'user-action' | 'tab-hidden' | 'inactivity' | 'error' = 'user-action'): void {
    console.log(`!!! [SSE] Disconnecting (reason: ${reason})...`);

    this.disconnectReason = reason;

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

    // Reset reconnection delay if this is an intentional disconnect
    if (reason === 'tab-hidden' || reason === 'inactivity') {
      this.reconnectDelay = 1000; // Reset to 1 second for quick reconnection
      this.reconnectAttempts = 0;
    }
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
