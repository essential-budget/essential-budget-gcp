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

// === HTTP ===

export interface HttpClientConfig {
  /** Base URL for API requests. Can be a string or a function that returns a string. */
  baseUrl: string | (() => string);
  /** Auth provider for getting tokens */
  auth: AuthProvider;
  /** Default headers added to every request */
  defaultHeaders?: Record<string, string>;
  /** Request timeout in milliseconds (default: 30000) */
  timeoutMs?: number;
  /** Maximum retry attempts (default: 3) */
  maxRetries?: number;
  /** Retry delay in milliseconds (default: 1000) */
  retryDelayMs?: number;
}

export interface RequestOptions {
  /** Request timeout override */
  timeoutMs?: number;
  /** Max retry override */
  maxRetries?: number;
  /** Correlation ID for request tracing */
  correlationId?: string;
  /** Abort signal */
  signal?: AbortSignal;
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
}

export type SSEEventHandler = (event: SSEEvent) => void;

// === MUTATION CONFIRMATION ===

export interface MutationConfirmationConfig {
  /** Entity types that require an active scope for confirmation */
  scopedEntityTypes: string[];
  /** Entity types confirmed without scope context */
  globalEntityTypes?: string[];
  /** Default timeout before triggering reconnection (default: 2000ms) */
  defaultTimeoutMs?: number;
  /** Minimum time between reconnection attempts (default: 5000ms) */
  reconnectionCooldownMs?: number;
}

// === UI FEEDBACK (app provides) ===

export interface FeedbackProvider {
  showSuccess?(message: string): void;
  showError?(message: string, context?: string): void;
  showVersionConflict?(context: string): void;
}

export interface OfflineProvider {
  isOffline(): boolean;
  onStatusChange?(callback: (offline: boolean) => void): () => void;
}

// === API REQUEST HOOK ===

export interface ApiCallOptions {
  /** Correlation ID for request/SSE matching */
  correlationId?: string;
  /** Whether this is an optimistic mutation (for creates/deletes) */
  optimistic?: boolean;
}

export interface UseApiRequestOptions<T> {
  /** Context string for error messages */
  context: string;
  /** Custom success message */
  successMessage?: string;
  /** Whether to show error toast (default: true) */
  showErrorToast?: boolean;
  /** Whether this is an optimistic create/delete */
  optimistic?: boolean;
  /** Whether to await SSE confirmation before resolving */
  awaitSSEConfirmation?: boolean;
  /** Whether SSE confirmation requires an active scope (default: true) */
  sseRequiresScope?: boolean;
  /** Called on success */
  onSuccess?: (result: T) => void;
  /** Called on version conflict */
  onVersionConflict?: (currentVersion: number, currentData: unknown) => void;
  /** Called when the request settles (like finally) */
  onSettled?: () => void;
}

/** Sanitized error returned by ApiErrorHandler */
export interface SanitizedError {
  message: string;
  code: string;
}
