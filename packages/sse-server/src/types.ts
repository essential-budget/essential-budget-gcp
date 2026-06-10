/** Base event structure matching sse-client's SSEEvent */
export interface SSEEvent {
  eventType: string;
  operation: string;
  entityId?: string;
  timestamp: string;
  correlationId?: string;
  data?: unknown;
  /** User ID who triggered the event (for routing) */
  userId?: string;
  /** Users with shared access (for multi-user scenarios) */
  sharedUserIds?: string[];
  /** If true, broadcast to ALL connected users */
  broadcastToAll?: boolean;
  /** Optional metadata */
  metadata?: {
    eventId?: string;
    skipPendingStorage?: boolean;
  };
}

/** Event with server metadata */
export interface SSEEventWithMetadata {
  event: SSEEvent;
  metadata: EventMetadata;
}

export interface EventMetadata {
  eventId: string;
  source: string;
  version: string;
  retryCount?: number;
  originalTimestamp?: string;
}

/** Abstraction over Hono's SSEStreamingApi or any other stream writer */
export interface StreamWriter {
  writeSSE(data: { id?: string; event?: string; data: string }): Promise<void>;
  onAbort(callback: () => void): void;
  /**
   * End the SSE response from the server side. Required so eviction and
   * heartbeat-timeout cleanup can release the underlying Cloud Run
   * concurrency slot immediately instead of waiting for the browser to
   * abort the socket (~6.5 min in observed behavior).
   */
  close(): void | Promise<void>;
}

/** Redis configuration */
export interface RedisConfig {
  host: string;
  port: number;
  password?: string;
  lazyConnect?: boolean;
}

/** Connection info tracked by SSEConnectionManager */
export interface SSEConnection {
  userId: string;
  stream: StreamWriter;
  lastActivity: Date;
  connectionId: string;
}

/** SSE Connection Manager configuration */
export interface SSEConnectionManagerConfig {
  /** Max connections per user per instance (default: 5) */
  maxConnectionsPerUser?: number;
  /** Connection timeout in ms (default: 300000 = 5 min) */
  connectionTimeoutMs?: number;
  /** Heartbeat frequency in ms (default: 30000 = 30s) */
  heartbeatFrequencyMs?: number;
  /** Instance ID (default: process.env.K_REVISION or random) */
  instanceId?: string;
}

/** Event bus interface for pub/sub */
export interface EventBus {
  publish(channel: string, event: SSEEvent): Promise<void>;
  subscribe(channel: string, handler: (event: SSEEvent) => void): Promise<void>;
  unsubscribe(
    channel: string,
    handler: (event: SSEEvent) => void,
  ): Promise<void>;

  // Pending event storage (guaranteed delivery)
  storePendingEvent(
    userId: string,
    eventId: string,
    event: SSEEvent,
  ): Promise<void>;
  ackEvents(userId: string, eventIds: string[]): Promise<void>;
  getPendingEvents(userId: string): Promise<SSEEvent[]>;

  // Connection tracking
  registerConnection(connectionId: string, userId: string): Promise<void>;
  refreshConnection(connectionId: string): Promise<void>;
  unregisterConnection(connectionId: string): Promise<void>;
  getConnectionStats(): Promise<{ total: number; uniqueUsers: number }>;

  // Instance tracking
  updateInstanceStats(
    instanceId: string,
    connectionCount: number,
  ): Promise<void>;
  getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  >;

  // Lifecycle
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
  isHealthy(): Promise<boolean>;
}

/** Correlation ID middleware configuration */
export interface CorrelationIdConfig {
  /** Paths that don't require a correlation ID header (auto-generated) */
  exemptPaths?: string[];
  /** Header names to check for correlation ID (default: x-correlation-id, x-request-id, x-trace-id) */
  headerNames?: string[];
}
