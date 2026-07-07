// === SHARED EVENT PROTOCOL (client + server agree on this) ===

/** Base event structure for all SSE events */
export interface SSEEvent {
  /** App-defined event type (e.g., 'order', 'user', 'product') */
  eventType: string;
  /** Operation that occurred */
  operation: 'created' | 'updated' | 'deleted' | string;
  /** ID of the affected entity */
  entityId?: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Links the original API request to this SSE event */
  correlationId?: string;
  /** Entity data (app-defined shape) */
  data?: unknown;
}

/** Event with server metadata (added by EventPublisher) */
export interface SSEEventWithMetadata {
  event: SSEEvent;
  metadata: {
    eventId: string;
    source: string;
    version: string;
    retryCount?: number;
    originalTimestamp?: string;
  };
}

// === AUTH ===

/** Pluggable auth provider (Firebase, Auth0, Clerk, custom JWT, etc.) */
export interface AuthProvider {
  getToken(): Promise<string | null>;
  onTokenRefresh?(callback: () => void): () => void;
}

// === MUTATION PIPELINE ===

export interface MutationOptions<T> {
  /** Operation name for logging (e.g., 'update-name') */
  operation: string;
  /** Apply optimistic update to UI. Runs BEFORE the API call. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  optimisticUpdate: () => any;
  /** Execute the API call. Runs AFTER optimistic update. */
  apiCall: () => Promise<T>;
  /** Rollback the optimistic update. Only called if API fails AND version check passes. */
  rollback: () => void;
  /** Optional validator for optimistic value. Return true if valid. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  validate?: (value: any) => boolean;
}

// === OPTIMISTIC STATE TRACKING ===

export interface PendingOptimistic {
  entityType: string;
  operation: 'create' | 'update' | 'delete';
  tempId?: string;
  entityId?: string;
  previousState?: unknown;
  rollback: () => void;
  timestamp: number;
}

/** Apps implement this to handle optimistic confirmations for their entity types */
export interface OptimisticConfirmHandler {
  /** Called when SSE confirms an optimistic create */
  confirmCreate(entityType: string, tempId: string, realData: unknown): void;
  /** Called when SSE confirms an optimistic update */
  confirmUpdate(entityType: string, entityId: string, realData: unknown): void;
  /** Called when SSE confirms an optimistic delete */
  confirmDelete(entityType: string, entityId: string): void;
}

// === SSE TRANSPORT ===

/** Transport function for SSE connections (e.g., wraps @microsoft/fetch-event-source) */
export type SSETransportFn = (
  url: string,
  options: {
    signal: AbortSignal;
    headers: Record<string, string>;
    onopen: (response: { ok: boolean; status: number }) => void | Promise<void>;
    onmessage: (msg: { event?: string; data: string }) => void;
    onerror: (error: unknown) => void;
    onclose: () => void;
  },
) => Promise<void>;

// === SSE CLIENT ===

export interface SSEClientConfig {
  /** SSE endpoint URL. Can be a string or a function that returns a string. */
  url: string | (() => string);
  /** Auth provider for getting tokens */
  auth: AuthProvider;
  /** Transport function — wraps fetchEventSource or similar */
  transport: SSETransportFn;
  /** Additional headers for the SSE connection */
  headers?: Record<string, string>;
  /** Reconnect backoff configuration */
  reconnectBackoff?: {
    initial: number;
    max: number;
    multiplier: number;
  };
  /** Heartbeat check interval in milliseconds (default: 30000) */
  heartbeatIntervalMs?: number;
  /** Heartbeat staleness threshold in milliseconds (default: 60000) */
  heartbeatStaleThresholdMs?: number;
  /** Duration of disconnection before notifying UI (default: 120000 = 2 min) */
  connectionStateNotifyThresholdMs?: number;
  /** Circuit breaker configuration */
  circuitBreaker?: import('./sse/SSECircuitBreaker.js').CircuitBreakerConfig;
  /** Called when the client wants to acknowledge an event */
  onAcknowledge?: (eventId: string) => void;
  /** Called on disconnect to flush pending acknowledgments */
  onFlushAcknowledgments?: () => Promise<void>;
  /** Called on connection errors (for logging) */
  onError?: (error: unknown) => void;
  /**
   * Periodic liveness ping. When set, the client POSTs the current
   * connectionId to the app (which forwards it to the backend) so an
   * idle-but-viewed stream is not falsely reaped. The app owns the transport
   * (this package must not import app helpers). Failures are non-fatal: the
   * client never reconnects, refetches, or trips the breaker on a failed ping.
   */
  onLivenessPing?: (connectionId: string) => void | Promise<void>;
  /** Liveness ping cadence in milliseconds (default: 25000 = 25s). */
  livenessPingIntervalMs?: number;
}

export type SSEEventHandler = (event: SSEEvent) => void;

// === MUTATION CONFIRMATION ===

export interface MutationConfirmationConfig {
  /** Entity types that require an active scope for confirmation */
  scopedEntityTypes: string[];
  /** Entity types confirmed without scope context */
  globalEntityTypes?: string[];
  /** Confirmation window before an unconfirmed entry is dropped; a missed echo
   *  does NOT reconnect (half-dead detection is HeartbeatMonitor's) (default: 2000ms) */
  defaultTimeoutMs?: number;
  /** Minimum time between reconnection attempts (default: 5000ms) */
  reconnectionCooldownMs?: number;
}

// === API REQUEST HOOK ===

export interface ApiCallOptions {
  /** Correlation ID for request/SSE matching */
  correlationId?: string;
  /** Whether this is an optimistic mutation (for creates/deletes) */
  optimistic?: boolean;
}

/** Sanitized error returned by ApiErrorHandler */
export interface SanitizedError {
  message: string;
  code: string;
}
