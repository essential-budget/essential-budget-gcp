/**
 * SSE (Server-Sent Events) Manager
 * Handles real-time updates from the backend via SSE
 * Replaces Firestore listeners with SSE connections
 */

import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import { BehaviorSubject, Observable, Subject } from 'rxjs';
import { filter, map } from 'rxjs/operators';

export enum ConnectionStatus {
  CONNECTING = 'connecting',
  CONNECTED = 'connected',
  DISCONNECTED = 'disconnected',
  ERROR = 'error',
}

export interface SSEEvent {
  id?: string;
  type: string;
  data: any;
  timestamp: number;
  correlationId?: string;
}

export interface ChangeEvent {
  type: 'budget' | 'item' | 'account' | 'category' | 'history' | 'user' | 'subscription' | 'bulk' | 'composite';
  operation: 'create' | 'update' | 'delete' | 'reorder' | 'resolve' | 'undo';
  entityId: string;
  budgetId?: string;
  data?: any;
  timestamp: number;
  correlationId?: string;
  affectedUsers?: string[];
}

export class SSEManager {
  private static instance: SSEManager;
  private eventSource: EventSource | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private connectionStatus$ = new BehaviorSubject<ConnectionStatus>(ConnectionStatus.DISCONNECTED);
  private events$ = new Subject<SSEEvent>();
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectDelay = 1000; // Start with 1 second
  private maxReconnectDelay = 30000; // Max 30 seconds
  private lastEventTime = Date.now();
  private eventBuffer: SSEEvent[] = [];
  private isOffline = false;

  private constructor() {
    // Listen for online/offline status
    window.addEventListener('online', this.handleOnline.bind(this));
    window.addEventListener('offline', this.handleOffline.bind(this));

    // Listen for auth state changes
    auth.onAuthStateChanged((user) => {
      if (user) {
        this.connect();
      } else {
        this.disconnect();
      }
    });
  }

  static getInstance(): SSEManager {
    if (!this.instance) {
      this.instance = new SSEManager();
    }
    return this.instance;
  }

  /**
   * Get connection status observable
   */
  getConnectionStatus(): Observable<ConnectionStatus> {
    return this.connectionStatus$.asObservable();
  }

  /**
   * Get all events observable
   */
  getEvents(): Observable<SSEEvent> {
    return this.events$.asObservable();
  }

  /**
   * Get filtered events by type
   */
  getEventsByType(type: string): Observable<SSEEvent> {
    return this.events$.pipe(
      filter(event => event.type === type)
    );
  }

  /**
   * Get change events for a specific entity type
   */
  getChangeEvents(entityType?: ChangeEvent['type']): Observable<ChangeEvent> {
    return this.events$.pipe(
      filter(event => event.type === 'change'),
      map(event => event.data as ChangeEvent),
      filter(change => !entityType || change.type === entityType)
    );
  }

  /**
   * Get change events for a specific budget
   */
  getBudgetChangeEvents(budgetId: string): Observable<ChangeEvent> {
    return this.getChangeEvents().pipe(
      filter(change => change.budgetId === budgetId)
    );
  }

  /**
   * Connect to SSE endpoint
   */
  async connect(): Promise<void> {
    if (this.eventSource || this.isOffline) {
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      console.warn('SSEManager: No authenticated user');
      return;
    }

    try {
      const token = await currentUser.getIdToken();
      const url = buildApiUrl('/api/sse');

      this.connectionStatus$.next(ConnectionStatus.CONNECTING);

      // Create EventSource with auth token in URL (SSE doesn't support headers)
      this.eventSource = new EventSource(`${url}?token=${encodeURIComponent(token)}`);

      // Handle connection open
      this.eventSource.onopen = () => {
        console.log('SSEManager: Connected');
        this.connectionStatus$.next(ConnectionStatus.CONNECTED);
        this.reconnectAttempts = 0;
        this.reconnectDelay = 1000;
        this.startHeartbeatMonitor();

        // Flush event buffer if any
        this.flushEventBuffer();
      };

      // Handle incoming messages
      this.eventSource.onmessage = (event) => {
        this.handleMessage(event);
      };

      // Handle specific event types
      this.eventSource.addEventListener('change', (event: any) => {
        this.handleChangeEvent(event);
      });

      this.eventSource.addEventListener('heartbeat', (event: any) => {
        this.handleHeartbeat(event);
      });

      this.eventSource.addEventListener('error', (event: any) => {
        this.handleErrorEvent(event);
      });

      // Handle connection errors
      this.eventSource.onerror = (error) => {
        console.error('SSEManager: Connection error', error);
        this.handleConnectionError();
      };

    } catch (error) {
      console.error('SSEManager: Failed to connect', error);
      this.connectionStatus$.next(ConnectionStatus.ERROR);
      this.scheduleReconnect();
    }
  }

  /**
   * Disconnect from SSE endpoint
   */
  disconnect(): void {
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }

    this.stopHeartbeatMonitor();
    this.clearReconnectTimer();
    this.connectionStatus$.next(ConnectionStatus.DISCONNECTED);
  }

  /**
   * Handle incoming message
   */
  private handleMessage(event: MessageEvent): void {
    try {
      const data = JSON.parse(event.data);
      const sseEvent: SSEEvent = {
        id: event.lastEventId,
        type: event.type || 'message',
        data,
        timestamp: Date.now(),
      };

      this.lastEventTime = Date.now();
      this.events$.next(sseEvent);
    } catch (error) {
      console.error('SSEManager: Failed to parse message', error);
    }
  }

  /**
   * Handle change event
   */
  private handleChangeEvent(event: MessageEvent): void {
    try {
      const changeData = JSON.parse(event.data);
      const sseEvent: SSEEvent = {
        id: event.lastEventId,
        type: 'change',
        data: changeData,
        timestamp: Date.now(),
        correlationId: changeData.correlationId,
      };

      this.lastEventTime = Date.now();

      // Buffer event if disconnected
      if (this.connectionStatus$.value !== ConnectionStatus.CONNECTED) {
        this.eventBuffer.push(sseEvent);
      } else {
        this.events$.next(sseEvent);
      }
    } catch (error) {
      console.error('SSEManager: Failed to parse change event', error);
    }
  }

  /**
   * Handle heartbeat event
   */
  private handleHeartbeat(event: MessageEvent): void {
    this.lastEventTime = Date.now();
    // Heartbeat received, connection is healthy
  }

  /**
   * Handle error event from server
   */
  private handleErrorEvent(event: MessageEvent): void {
    try {
      const errorData = JSON.parse(event.data);
      console.error('SSEManager: Server error', errorData);

      // Emit error event
      const sseEvent: SSEEvent = {
        type: 'error',
        data: errorData,
        timestamp: Date.now(),
      };
      this.events$.next(sseEvent);
    } catch (error) {
      console.error('SSEManager: Failed to parse error event', error);
    }
  }

  /**
   * Handle connection error
   */
  private handleConnectionError(): void {
    this.connectionStatus$.next(ConnectionStatus.ERROR);
    this.disconnect();
    this.scheduleReconnect();
  }

  /**
   * Schedule reconnection with exponential backoff
   */
  private scheduleReconnect(): void {
    if (this.isOffline) {
      return;
    }

    this.clearReconnectTimer();

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error('SSEManager: Max reconnection attempts reached');
      this.connectionStatus$.next(ConnectionStatus.DISCONNECTED);
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(
      this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1),
      this.maxReconnectDelay
    );

    console.log(`SSEManager: Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  /**
   * Clear reconnect timer
   */
  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * Start heartbeat monitor
   */
  private startHeartbeatMonitor(): void {
    this.stopHeartbeatMonitor();

    // Check for heartbeat every 35 seconds (server sends every 30s)
    this.heartbeatTimer = setInterval(() => {
      const timeSinceLastEvent = Date.now() - this.lastEventTime;

      if (timeSinceLastEvent > 35000) {
        console.warn('SSEManager: Heartbeat timeout, reconnecting');
        this.handleConnectionError();
      }
    }, 35000);
  }

  /**
   * Stop heartbeat monitor
   */
  private stopHeartbeatMonitor(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * Flush event buffer
   */
  private flushEventBuffer(): void {
    if (this.eventBuffer.length > 0) {
      console.log(`SSEManager: Flushing ${this.eventBuffer.length} buffered events`);
      this.eventBuffer.forEach(event => {
        this.events$.next(event);
      });
      this.eventBuffer = [];
    }
  }

  /**
   * Handle online event
   */
  private handleOnline(): void {
    console.log('SSEManager: Network online');
    this.isOffline = false;
    if (auth.currentUser) {
      this.connect();
    }
  }

  /**
   * Handle offline event
   */
  private handleOffline(): void {
    console.log('SSEManager: Network offline');
    this.isOffline = true;
    this.disconnect();
  }

  /**
   * Force reconnect (useful for manual retry)
   */
  forceReconnect(): void {
    this.disconnect();
    this.reconnectAttempts = 0;
    this.connect();
  }
}

// Export singleton instance
export const sseManager = SSEManager.getInstance();