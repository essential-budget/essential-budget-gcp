/**
 * SSEClient - Generic Server-Sent Events client
 *
 * Generic Server-Sent Events client. Provides:
 * - Pattern-based event subscriptions
 * - Reconnection with exponential backoff + jitter
 * - Heartbeat monitoring for stale connection detection
 * - Circuit breaker to prevent reconnection storms
 * - Injectable auth and transport (no framework dependencies)
 */

import type { SSEClientConfig, SSEEvent, SSEEventHandler } from '../types.js';
import { HeartbeatMonitor } from './HeartbeatMonitor.js';
import { SSECircuitBreaker } from './SSECircuitBreaker.js';
import { ConnectionReadyTracker } from './ConnectionReadyTracker.js';

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting-silent'
  | 'reconnecting-notify';

export class SSEClient {
  private abortController: AbortController | null = null;
  private listeners = new Map<string, Set<(data: unknown) => void>>();
  private anyHandlers = new Set<SSEEventHandler>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay: number;
  private readonly maxReconnectDelay: number;
  private readonly reconnectMultiplier: number;
  private isConnecting = false;
  private connectionId: string | null = null;
  private connectedFlag = false;
  private reconnectAttempts = 0;
  private disconnectReason: string | null = null;
  private disconnectedSince: Date | null = null;
  private currentState: ConnectionState = 'disconnected';
  private readonly notifyThresholdMs: number;
  private pendingReconnect = false;
  private readonly connectionTracker = new ConnectionReadyTracker();
  private readonly heartbeatMonitor: HeartbeatMonitor;
  private readonly circuitBreaker: SSECircuitBreaker;
  private readonly config: SSEClientConfig;

  constructor(config: SSEClientConfig) {
    this.config = config;
    this.reconnectDelay = config.reconnectBackoff?.initial ?? 1000;
    this.maxReconnectDelay = config.reconnectBackoff?.max ?? 30000;
    this.reconnectMultiplier = config.reconnectBackoff?.multiplier ?? 2;
    this.notifyThresholdMs = config.connectionStateNotifyThresholdMs ?? 120_000;
    this.heartbeatMonitor = new HeartbeatMonitor({
      stalenessThresholdMs: config.heartbeatStaleThresholdMs,
      checkIntervalMs: config.heartbeatIntervalMs,
    });
    this.circuitBreaker = new SSECircuitBreaker(config.circuitBreaker);
  }

  /** Connect to the SSE endpoint */
  async connect(): Promise<void> {
    if (this.abortController || this.isConnecting) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!this.circuitBreaker.canAttemptConnection()) return;

    this.pendingReconnect = false;
    this.isConnecting = true;
    this.currentState = 'connecting';
    this.connectionTracker.onConnecting();

    try {
      const token = await this.config.auth.getToken();
      if (!token) {
        this.isConnecting = false;
        this.currentState = 'disconnected';
        return;
      }

      const currentAbortController = new AbortController();
      this.abortController = currentAbortController;

      const url = typeof this.config.url === 'function'
        ? this.config.url()
        : this.config.url;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        ...this.config.headers,
      };

      await this.config.transport(url, {
        signal: currentAbortController.signal,
        headers,

        onopen: (response) => {
          if (currentAbortController.signal.aborted) {
            throw new Error('Connection aborted during handshake');
          }

          if (response.ok) {
            this.onConnectionEstablished();
          } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            throw new Error(`SSE client error: ${response.status}`);
          } else {
            throw new Error(`SSE server error: ${response.status}`);
          }
        },

        onmessage: (msg) => {
          this.handleRawMessage(msg);
        },

        onerror: (err) => {
          if (!currentAbortController.signal.aborted) {
            this.config.onError?.(err);
          }
          throw err;
        },

        onclose: () => { /* triggers reconnection via catch */ },
      }).catch((error) => {
        // Ignore errors from stale connections
        if (this.abortController !== currentAbortController) return;

        const isIntentionalAbort =
          (error as { name?: string })?.name === 'AbortError' ||
          currentAbortController.signal.aborted;
        if (isIntentionalAbort) return;

        this.connectedFlag = false;
        this.isConnecting = false;
        this.abortController = null;
        this.circuitBreaker.onFailure();
        this.scheduleReconnect();
      });
    } catch {
      this.connectedFlag = false;
      this.isConnecting = false;
      this.abortController = null;
      this.circuitBreaker.onFailure();
      this.scheduleReconnect();
    }
  }

  /** Disconnect from SSE */
  disconnect(reason?: string): void {
    this.disconnectReason = reason ?? 'user-action';
    this.connectionTracker.onDisconnected();
    this.heartbeatMonitor.stop();
    this.currentState = 'disconnected';

    this.config.onFlushAcknowledgments?.().catch(() => {});

    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
      this.connectionId = null;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.connectedFlag = false;
    this.isConnecting = false;

    const intentional = ['tab-hidden', 'inactivity'].includes(this.disconnectReason);
    if (intentional) {
      this.reconnectDelay = this.config.reconnectBackoff?.initial ?? 1000;
      this.reconnectAttempts = 0;
    }
  }

  /** Register handler for an event type (e.g., 'order', 'order.created') */
  on(eventType: string, handler: SSEEventHandler): () => void {
    return this.subscribe(eventType, handler as (data: unknown) => void);
  }

  /** Register handler for ALL data change events (useful for confirmation tracking) */
  onAny(handler: SSEEventHandler): () => void {
    this.anyHandlers.add(handler);
    return () => { this.anyHandlers.delete(handler); };
  }

  /** Acknowledge receipt of an event (delegates to config.onAcknowledge) */
  acknowledge(eventId: string): void {
    this.config.onAcknowledge?.(eventId);
  }

  /** Whether the client is currently connected */
  get isConnected(): boolean {
    return this.connectedFlag && this.abortController !== null;
  }

  /** Whether a reconnect was deferred because the tab was hidden */
  get hasPendingReconnect(): boolean {
    return this.pendingReconnect;
  }

  /** Current connection state */
  get connectionState(): ConnectionState {
    return this.currentState;
  }

  /** Register handler for reconnection (fires when connection re-establishes) */
  onReconnect(handler: () => void): () => void {
    return this.subscribe('system.connected', handler as (data: unknown) => void);
  }

  /** Register handler for heartbeat staleness detection */
  onHeartbeatStale(handler: () => void): () => void {
    return this.subscribe('system.heartbeatStale', handler as (data: unknown) => void);
  }

  /** Wait for connection to be ready */
  async waitForConnection(timeoutMs = 5000): Promise<boolean> {
    return this.connectionTracker.waitForReady(() => this.isConnected, timeoutMs);
  }

  /** Get the server-assigned connection ID */
  getConnectionId(): string | null {
    return this.connectionId;
  }

  /**
   * Pattern-based subscription (core mechanism).
   * Patterns: 'eventType', 'eventType.operation', 'eventType.entityId', 'system.*'
   */
  subscribe(pattern: string, handler: (data: unknown) => void): () => void {
    if (!this.listeners.has(pattern)) {
      this.listeners.set(pattern, new Set());
    }
    this.listeners.get(pattern)!.add(handler);
    return () => this.unsubscribe(pattern, handler);
  }

  /** Remove a subscription */
  unsubscribe(pattern: string, handler: (data: unknown) => void): void {
    this.listeners.get(pattern)?.delete(handler);
    if (this.listeners.get(pattern)?.size === 0) {
      this.listeners.delete(pattern);
    }
  }

  /** Remove all listeners */
  clearListeners(): void {
    this.listeners.clear();
    this.anyHandlers.clear();
  }

  /** Access the internal circuit breaker (for external state checks) */
  getCircuitBreaker(): SSECircuitBreaker {
    return this.circuitBreaker;
  }

  // --- Private ---

  private onConnectionEstablished(): void {
    this.connectedFlag = true;
    this.isConnecting = false;
    this.reconnectDelay = this.config.reconnectBackoff?.initial ?? 1000;
    this.reconnectAttempts = 0;
    this.disconnectReason = null;
    this.disconnectedSince = null;
    this.currentState = 'connected';

    this.connectionTracker.onReady();
    this.circuitBreaker.onSuccess();

    this.heartbeatMonitor.start({
      onStale: () => {
        this.notifyListeners('system.heartbeatStale', {});
        this.disconnect('error');
        this.scheduleReconnect();
      },
      isConnected: () => this.connectedFlag,
    });

    this.notifyListeners('system.connection-state', {
      state: 'connected',
      disconnectedSince: null,
      attemptCount: 0,
    });
  }

  private handleRawMessage(msg: { event?: string; data: string }): void {
    try {
      if (msg.event === 'heartbeat') {
        this.heartbeatMonitor.onHeartbeatReceived();
        this.notifyListeners('system.heartbeat', {});
        return;
      }

      if (!msg.data || msg.data.trim() === '') return;

      const data = JSON.parse(msg.data);

      if (msg.event) {
        this.handleEventMessage(msg.event, data);
      } else {
        this.handleMessage(data);
      }
    } catch {
      // Parse errors silently ignored
    }
  }

  private handleEventMessage(eventType: string, data: Record<string, unknown>): void {
    if (eventType === 'connected' || data.type === 'connected') {
      this.connectionId = (data.connectionId as string) || null;
      this.notifyListeners('system.connected', data);
      return;
    }

    if (eventType === 'heartbeat' || data.type === 'heartbeat') {
      this.heartbeatMonitor.onHeartbeatReceived();
      this.notifyListeners('system.heartbeat', {});
      return;
    }

    if (eventType === 'shutdown' || data.type === 'shutdown') {
      this.notifyListeners('system.shutdown', data);
      this.disconnect();
      return;
    }

    this.handleDataChangeEvent(data as unknown as SSEEvent);
  }

  private handleMessage(data: Record<string, unknown>): void {
    if (data.type === 'connected' || data.type === 'heartbeat' || data.type === 'shutdown') {
      this.handleSystemEvent(data);
      return;
    }

    if (data.type === 'system.pendingEventsFailed') {
      this.notifyListeners('system.pendingEventsFailed', data);
      return;
    }

    if (data.eventType) {
      this.handleDataChangeEvent(data as unknown as SSEEvent);
    }
  }

  private handleSystemEvent(event: Record<string, unknown>): void {
    const type = event.type as string;

    switch (type) {
      case 'connected':
        this.connectionId = (event.connectionId as string) || null;
        break;
      case 'shutdown':
        this.disconnect();
        break;
      case 'heartbeat':
        this.heartbeatMonitor.onHeartbeatReceived();
        break;
    }

    this.notifyListeners(`system.${type}`, event);
  }

  private handleDataChangeEvent(event: SSEEvent): void {
    this.notifyListeners(event.eventType, event);
    this.notifyListeners(`${event.eventType}.${event.operation}`, event);

    if (event.entityId) {
      this.notifyListeners(`${event.eventType}.${event.entityId}`, event);
    }

    for (const handler of this.anyHandlers) {
      try { handler(event); } catch { /* listener errors don't propagate */ }
    }
  }

  private notifyListeners(pattern: string, data: unknown): void {
    const handlers = this.listeners.get(pattern);
    if (handlers) {
      for (const handler of handlers) {
        try { handler(data); } catch { /* listener errors don't propagate */ }
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
      this.connectionId = null;
    }

    if (this.reconnectTimer) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (typeof document !== 'undefined' && document.hidden) {
      // Record intent so handleBecameActive can pick it up on tab resume.
      // Without this, staleness detection while backgrounded loses the reconnect.
      this.pendingReconnect = true;
      return;
    }
    if (!this.circuitBreaker.canAttemptConnection()) return;

    if (!this.disconnectedSince) {
      this.disconnectedSince = new Date();
    }

    const disconnectedDuration = Date.now() - this.disconnectedSince.getTime();
    this.reconnectAttempts++;

    const intentional = ['tab-hidden', 'inactivity'].includes(this.disconnectReason ?? '');
    if (!intentional && disconnectedDuration > this.notifyThresholdMs) {
      this.currentState = 'reconnecting-notify';
      this.notifyListeners('system.connection-state', {
        state: this.currentState,
        disconnectedSince: this.disconnectedSince,
        attemptCount: this.reconnectAttempts,
      });
    } else {
      this.currentState = 'reconnecting-silent';
    }

    // Jitter (±30%) prevents thundering herd on mass reconnection
    const jitter = 0.7 + Math.random() * 0.6;
    const jitteredDelay = Math.floor(this.reconnectDelay * jitter);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, jitteredDelay);

    this.reconnectDelay = Math.min(
      this.reconnectDelay * this.reconnectMultiplier,
      this.maxReconnectDelay,
    );
  }
}
