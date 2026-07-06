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
  private livenessPingTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly livenessPingIntervalMs: number;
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
    this.livenessPingIntervalMs = config.livenessPingIntervalMs ?? 25_000;
    this.heartbeatMonitor = new HeartbeatMonitor({
      stalenessThresholdMs: config.heartbeatStaleThresholdMs,
      checkIntervalMs: config.heartbeatIntervalMs,
    });
    this.circuitBreaker = new SSECircuitBreaker(config.circuitBreaker);
  }

  /**
   * Establish an SSE connection to the configured endpoint.
   *
   * ─────────────────────────────────────────────────────────────────────
   * CRITICAL CONCURRENCY INVARIANT — DO NOT VIOLATE
   * ─────────────────────────────────────────────────────────────────────
   *
   * `this.abortController` MUST be assigned BEFORE the first `await` in
   * this method (see the assignment a few lines below, before
   * `await this.config.auth.getToken()`).
   *
   * WHY THIS ORDERING MATTERS
   *
   * The first `await` in this method yields the event loop. While the
   * promise is pending, other handlers on the page can call `connect()`
   * again. The guard at the top of this method (`if (this.abortController
   * || this.isConnecting) return`) is what prevents duplicate connections.
   *
   * If `abortController` is still `null` when a concurrent caller arrives,
   * the `isConnecting` flag alone is not sufficient — the caller still
   * passes the guard's `abortController` check (null = "no connection") and
   * proceeds. Each racing caller then opens its own HTTP stream to
   * `/api/sse/stream`. The result is 3+ concurrent SSE connections per
   * user, each holding a Cloud Run instance slot for ~5 minutes (the
   * heartbeat-timeout fallback, since the orphaned streams have no client
   * to close them).
   *
   * KNOWN RACING CALLERS (as of 2026-04-25)
   *
   *   • `apps/mobile/src/contexts/AppContext.tsx` — Firebase auth state change
   *   • `apps/mobile/src/hooks/useAppLifecycle.ts` — inactivity recovery
   *   • `apps/mobile/src/hooks/useAppLifecycle.ts` — visibility change (tab focus)
   *   • `apps/mobile/src/hooks/useAppLifecycle.ts` — browser online event
   *   • `apps/mobile/src/services/MutationConfirmationTracker.ts` — reconnect on ack failure
   *
   * Any future caller that triggers `connect()` from a lifecycle event
   * adds another racing path. The fix below protects against all of them
   * uniformly — DO NOT add per-caller dedupe logic; rely on this invariant.
   *
   * WHAT GOES WRONG IF YOU REVERT THIS
   *
   * The bug this guards against caused the 2026-04-24 production incident:
   *   • 3 concurrent SSE streams per user (verified in Cloud Run logs)
   *   • Cloud Run instance count pinned at the `maxScale` ceiling (3)
   *   • Combined with `--no-cpu-throttling`, instances never released
   *   • ~\$120-180/month cost bleed for 17+ hours before detection
   *   • Heartbeat-timeout closes every 5 minutes, immediately re-opened
   *
   * If you find yourself "simplifying" this method by moving the
   * AbortController assignment below the `await`, STOP. Read
   * `docs/production-incidents/2026-04-25-investigation-summary.md` first.
   *
   * THE RE-ENTRANCY CHECK AFTER `await`
   *
   * Even with the AbortController assigned eagerly, the connection we
   * created may have been superseded by a later `connect()` call (e.g.,
   * `disconnect()` was called and then `connect()` was called again
   * during our await). The check `this.abortController !== currentAbortController`
   * detects this and exits cleanly without opening the stream — the newer
   * `connect()` call owns the active connection.
   * ─────────────────────────────────────────────────────────────────────
   */
  async connect(): Promise<void> {
    console.debug('[SSE-Client] connect() called');
    // Guard 1: dedupe against concurrent callers. Both checks matter —
    // `abortController` catches racers that arrive AFTER we've assigned it
    // (eagerly, see below); `isConnecting` is a belt-and-suspenders flag.
    if (this.abortController || this.isConnecting) {
      console.debug(
        '[SSE-Client] connect() bailed at guard (already connecting/connected)',
      );
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) return;
    if (!this.circuitBreaker.canAttemptConnection()) {
      // Self-heal: without this, a caller blocked by the open breaker would
      // leave no retry armed and the client could stay disconnected for the
      // whole session (no lifecycle transition = no further connect() call).
      this.scheduleBreakerHalfOpenRetry();
      return;
    }

    this.pendingReconnect = false;
    this.isConnecting = true;
    this.currentState = 'connecting';
    this.connectionTracker.onConnecting();

    // INVARIANT (see method docstring): abortController MUST be assigned
    // here, BEFORE the first `await`. This closes the race window for
    // concurrent `connect()` callers — they will see a non-null
    // `abortController` and exit at Guard 1.
    const currentAbortController = new AbortController();
    this.abortController = currentAbortController;
    console.debug(
      '[SSE-Client] connect() acquired abortController, awaiting token',
    );

    try {
      const token = await this.config.auth.getToken();
      // Re-entrancy check: if our connection was superseded during the
      // await (e.g., disconnect() + connect() was called), bail out so the
      // newer connect() call owns the active connection. See docstring.
      if (
        currentAbortController.signal.aborted ||
        this.abortController !== currentAbortController
      ) {
        console.debug(
          '[SSE-Client] connect() bailed at re-entrancy check (superseded during token lookup)',
        );
        return;
      }
      if (!token) {
        this.isConnecting = false;
        this.abortController = null;
        this.currentState = 'disconnected';
        return;
      }

      const url =
        typeof this.config.url === 'function'
          ? this.config.url()
          : this.config.url;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        ...this.config.headers,
      };

      await this.config
        .transport(url, {
          signal: currentAbortController.signal,
          headers,

          onopen: (response) => {
            if (currentAbortController.signal.aborted) {
              throw new Error('Connection aborted during handshake');
            }

            if (response.ok) {
              this.onConnectionEstablished();
            } else if (
              response.status >= 400 &&
              response.status < 500 &&
              response.status !== 429
            ) {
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

          onclose: () => {
            /* triggers reconnection via catch */
          },
        })
        .catch((error) => {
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
      // Supersede guard (mirrors the transport .catch above): if a newer
      // connect() took over while our getToken() was pending and then
      // rejected, mutating shared state here would clobber the live
      // connection and can spawn a duplicate stream on the next timer.
      if (this.abortController !== currentAbortController) return;
      this.connectedFlag = false;
      this.isConnecting = false;
      this.abortController = null;
      this.circuitBreaker.onFailure();
      this.scheduleReconnect();
    }
  }

  /** Disconnect from SSE */
  disconnect(reason?: string): void {
    console.debug(
      `[SSE-Client] disconnect() called (reason=${reason ?? 'user-action'})`,
    );
    this.disconnectReason = reason ?? 'user-action';
    this.connectionTracker.onDisconnected();
    this.heartbeatMonitor.stop();
    this.stopLivenessPing();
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

    const intentional = ['tab-hidden', 'inactivity'].includes(
      this.disconnectReason,
    );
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
    return () => {
      this.anyHandlers.delete(handler);
    };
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
    return this.subscribe(
      'system.connected',
      handler as (data: unknown) => void,
    );
  }

  /** Register handler for heartbeat staleness detection */
  onHeartbeatStale(handler: () => void): () => void {
    return this.subscribe(
      'system.heartbeatStale',
      handler as (data: unknown) => void,
    );
  }

  /** Wait for connection to be ready */
  async waitForConnection(timeoutMs = 5000): Promise<boolean> {
    return this.connectionTracker.waitForReady(
      () => this.isConnected,
      timeoutMs,
    );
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

  private handleEventMessage(
    eventType: string,
    data: Record<string, unknown>,
  ): void {
    if (eventType === 'connected' || data.type === 'connected') {
      this.connectionId = (data.connectionId as string) || null;
      // Start pinging only now that we have a server-assigned id (onopen is
      // too early — the id arrives on this event).
      this.startLivenessPing();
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
    if (
      data.type === 'connected' ||
      data.type === 'heartbeat' ||
      data.type === 'shutdown'
    ) {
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
        this.startLivenessPing();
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
      try {
        handler(event);
      } catch {
        /* listener errors don't propagate */
      }
    }
  }

  private notifyListeners(pattern: string, data: unknown): void {
    const handlers = this.listeners.get(pattern);
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(data);
        } catch {
          /* listener errors don't propagate */
        }
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
      this.connectionId = null;
    }
    // The connection (and its id) is gone; stop pinging until the next
    // 'connected' event restarts the loop with the new id.
    this.stopLivenessPing();

    if (this.reconnectTimer) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (typeof document !== 'undefined' && document.hidden) {
      // Record intent so handleBecameActive can pick it up on tab resume.
      // Without this, staleness detection while backgrounded loses the reconnect.
      this.pendingReconnect = true;
      return;
    }
    if (!this.circuitBreaker.canAttemptConnection()) {
      // Previously this returned with NO timer armed, so once the breaker
      // opened (3 failures, e.g. one brief server blip) an actively used
      // visible tab had no internal retry path left: every external
      // re-trigger is transition-based (visibility/online/inactivity) and a
      // continuously active tab never fires one. Sync stayed dead for the
      // session. Instead, arm a single retry for when the breaker reaches
      // half-open.
      this.scheduleBreakerHalfOpenRetry();
      return;
    }

    if (!this.disconnectedSince) {
      this.disconnectedSince = new Date();
    }

    const disconnectedDuration = Date.now() - this.disconnectedSince.getTime();
    this.reconnectAttempts++;

    const intentional = ['tab-hidden', 'inactivity'].includes(
      this.disconnectReason ?? '',
    );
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

  /**
   * Arm a single retry for when the open circuit breaker reaches half-open.
   *
   * Never tightens the retry loop: the delay is the breaker's own remaining
   * cooldown plus positive jitter (so the attempt lands strictly after the
   * half-open boundary and mass reconnections do not align). If the
   * half-open attempt fails, the breaker re-opens and the failure path
   * re-arms via scheduleReconnect(), so the steady-state retry period while
   * the server is down equals the breaker cooldown (5 min by default).
   * Cleared by disconnect() like the regular reconnect timer.
   */
  private scheduleBreakerHalfOpenRetry(): void {
    if (this.reconnectTimer) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const waitMs = this.circuitBreaker.getTimeUntilHalfOpen();
    const jitterMs = 1000 + Math.floor(Math.random() * 2000);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (typeof document !== 'undefined' && document.hidden) {
        // Same deferral as scheduleReconnect's hidden branch: let
        // handleBecameActive pick the reconnect up on tab resume.
        this.pendingReconnect = true;
        return;
      }
      this.connect();
    }, waitMs + jitterMs);
  }

  // --- Liveness ping ---
  //
  // On an idle solo budget there are no data events, so the server's
  // time-since-last-event reap would false-positive a healthy stream every 5
  // minutes. This periodic ping gives the backend a signal it can trust that
  // the client is still here. It is deliberately decoupled from reconnect and
  // circuit-breaker logic: a failed ping (network blip, or a 404 from an old
  // backend revision mid-deploy) must never trigger a reconnect, refetch, or
  // breaker trip. Client-side staleness detection stays owned by
  // HeartbeatMonitor; this does not duplicate that.

  private startLivenessPing(): void {
    if (!this.config.onLivenessPing) return;
    this.stopLivenessPing();
    this.scheduleNextLivenessPing();
  }

  private scheduleNextLivenessPing(): void {
    // Small jitter (±10%) so mass (re)connections do not align their pings.
    const jitter = 0.9 + Math.random() * 0.2;
    const delay = Math.floor(this.livenessPingIntervalMs * jitter);
    this.livenessPingTimer = setTimeout(() => {
      this.livenessPingTimer = null;
      void this.sendLivenessPing();
    }, delay);
  }

  private async sendLivenessPing(): Promise<void> {
    // Read the id fresh each tick: a reconnect mints a new id, and a stale id
    // must never be pinged. If there's no live connection, stop quietly — the
    // next 'connected' event restarts the loop.
    const connectionId = this.connectionId;
    if (!connectionId || !this.connectedFlag) return;

    try {
      await this.config.onLivenessPing?.(connectionId);
    } catch {
      // Non-fatal by design (see block comment above).
    }

    // Reschedule only while still connected with a live id.
    if (this.connectedFlag && this.connectionId) {
      this.scheduleNextLivenessPing();
    }
  }

  private stopLivenessPing(): void {
    if (this.livenessPingTimer) {
      clearTimeout(this.livenessPingTimer);
      this.livenessPingTimer = null;
    }
  }
}
