/**
 * SSEConnectionManager - Manages SSE connections and broadcasts events.
 *
 * Generic version: uses StreamWriter interface (not Hono-specific).
 * Subscribes to an EventBus for cross-instance event delivery.
 */

import type {
  SSEEvent,
  SSEEventWithMetadata,
  SSEConnection,
  SSEConnectionManagerConfig,
  EventBus,
  StreamWriter,
} from '../types.js';
import { livenessKey } from './liveness.js';

export class SSEConnectionManager {
  private connections = new Map<string, Set<SSEConnection>>();
  private connectionById = new Map<string, SSEConnection>();
  private heartbeatInterval: ReturnType<typeof globalThis.setInterval> | null =
    null;
  private heartbeatCount = 0;
  private eventBusInitialized = false;
  // Serializes cross-event processing (S-M3); never rejects (errors logged).
  private eventProcessingChain: Promise<void> = Promise.resolve();

  private readonly maxConnectionsPerUser: number;
  private readonly connectionTimeoutMs: number;
  private readonly heartbeatFrequencyMs: number;
  readonly instanceId: string;

  constructor(
    private readonly eventBus: EventBus,
    config?: SSEConnectionManagerConfig,
  ) {
    this.maxConnectionsPerUser = config?.maxConnectionsPerUser ?? 5;
    this.connectionTimeoutMs = config?.connectionTimeoutMs ?? 5 * 60 * 1000;
    this.heartbeatFrequencyMs = config?.heartbeatFrequencyMs ?? 30 * 1000;
    this.instanceId =
      config?.instanceId ??
      process.env.K_REVISION ??
      `local-${Math.random().toString(36).substring(2, 8)}`;

    this.startHeartbeat();
    this.initializeEventBus();
  }

  private async initializeEventBus(): Promise<void> {
    if (this.eventBusInitialized) return;

    try {
      await this.eventBus.initialize();

      await this.eventBus.subscribe('data-changes', async (event: SSEEvent) => {
        const eventWithMetadata: SSEEventWithMetadata = {
          event,
          metadata: {
            eventId: event.correlationId || `bus-${Date.now()}`,
            source: 'api',
            version: '1.0.0',
          },
        };
        // Per-instance FIFO (S-M3): back-to-back events used to process
        // concurrently, and a slow write for event 1 could let event 2
        // overtake it. The client treats out-of-order timestamps as
        // corruption and answers with a FULL budget refetch, so ordering is
        // cheaper than the recovery. Per-event volume is low (1-3 events per
        // mutation); within one event, connections fan out in parallel.
        this.eventProcessingChain = this.eventProcessingChain
          .then(() => this.handleDataChangeEvent(eventWithMetadata))
          .catch((error) => {
            console.error('[SSE] Event processing failed:', error);
          });
        await this.eventProcessingChain;
      });

      this.eventBusInitialized = true;
    } catch (error) {
      console.error('[SSE] Failed to initialize event bus:', error);
      setTimeout(() => this.initializeEventBus(), 5000);
    }
  }

  addConnection(userId: string, stream: StreamWriter): string {
    const userConnections = this.connections.get(userId);
    if (userConnections && userConnections.size >= this.maxConnectionsPerUser) {
      const oldest = this.findOldestConnection(userConnections);
      if (oldest) {
        const evictedAgeMs = Date.now() - oldest.lastActivity.getTime();
        console.log(
          JSON.stringify({
            message: '[SSE] Connection evicted',
            reason: 'maxConnectionsPerUser exceeded',
            userId,
            evictedConnectionId: oldest.connectionId,
            evictedConnectionAgeMs: evictedAgeMs,
            userConnectionCount: userConnections.size,
            maxConnectionsPerUser: this.maxConnectionsPerUser,
          }),
        );
        this.removeConnection(oldest.connectionId);
      }
    }

    const connectionId = `${userId}_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    const connection: SSEConnection = {
      userId,
      stream,
      lastActivity: new Date(),
      connectionId,
      // Precomputed once — connectionId and userId are immutable — so the
      // heartbeat sweep can MGET liveness keys without re-hashing per sweep.
      livenessKey: livenessKey(connectionId, userId),
    };

    if (!this.connections.has(userId)) {
      this.connections.set(userId, new Set());
    }
    this.connections.get(userId)!.add(connection);
    this.connectionById.set(connectionId, connection);

    this.eventBus.registerConnection(connectionId, userId).catch((err) => {
      console.error('[SSE] Failed to register connection:', err);
    });

    // Not awaited; must be .catch-wrapped because the client can disconnect
    // between addConnection and this write. Under Node (USE_HTTP2 staging
    // path) an unhandled rejection terminates the process.
    this.sendToConnection(connection, {
      type: 'connected',
      timestamp: new Date().toISOString(),
      connectionId,
    }).catch(() => {
      this.removeConnection(connectionId);
    });

    this.sendPendingEvents(connection).catch((error) => {
      console.error(`[SSE] Failed to send pending events to ${userId}:`, error);
    });

    return connectionId;
  }

  removeConnection(connectionId: string): void {
    const connection = this.connectionById.get(connectionId);
    if (!connection) return;

    const userConnections = this.connections.get(connection.userId);
    if (userConnections) {
      userConnections.delete(connection);
      if (userConnections.size === 0) {
        this.connections.delete(connection.userId);
      }
    }

    this.connectionById.delete(connectionId);

    // Force-close the underlying HTTP stream so the Cloud Run concurrency
    // slot is released immediately. Without this, evicted connections (e.g.,
    // when a user exceeds maxConnectionsPerUser or a heartbeat times out)
    // sit in-flight until the browser aborts the socket on its own — observed
    // to take ~6.5 minutes — leaking slots the whole time.
    try {
      const result = connection.stream.close();
      if (result instanceof Promise) {
        result.catch(() => {
          /* already closed or write failed — fine */
        });
      }
    } catch {
      // Stream may already be closed (normal for client-driven aborts)
    }

    this.eventBus.unregisterConnection(connectionId).catch((err) => {
      console.error('[SSE] Failed to unregister connection:', err);
    });
  }

  /**
   * Force-close every connection a user has on this instance, via the same
   * close path used for eviction (stream closed, Cloud Run slot released,
   * Redis unregistered). Used for account-disable: the event bus delivers
   * user:disabled to every instance, and each closes its local connections.
   */
  closeAllForUser(userId: string): void {
    const userConnections = this.connections.get(userId);
    if (!userConnections) return;
    const connectionIds = [...userConnections].map((c) => c.connectionId);
    for (const connectionId of connectionIds) {
      this.removeConnection(connectionId);
    }
  }

  async handleDataChangeEvent(
    eventWithMetadata: SSEEventWithMetadata,
  ): Promise<void> {
    const event = eventWithMetadata.event;

    const eventMetadata = event.metadata;
    const eventId = eventMetadata?.eventId;
    const skipPendingStorage = eventMetadata?.skipPendingStorage ?? false;

    const sanitizedEvent = this.sanitizeEventForClient(event);

    if (event.broadcastToAll) {
      await this.broadcastToAllConnectedUsers(sanitizedEvent);
      return;
    }

    const affectedUsers = new Set<string>();
    if (event.userId) affectedUsers.add(event.userId);
    if (event.sharedUserIds) {
      for (const id of event.sharedUserIds) {
        if (id) affectedUsers.add(id);
      }
    }

    if (affectedUsers.size === 0) return;

    for (const userId of affectedUsers) {
      if (!skipPendingStorage && eventId) {
        try {
          await this.eventBus.storePendingEvent(
            userId,
            eventId,
            sanitizedEvent,
          );
        } catch (error) {
          console.error(
            `[SSE] Failed to store pending event for user ${userId}:`,
            error,
          );
        }
      }
      await this.broadcastToUser(userId, sanitizedEvent);
    }

    // Account disabled: broadcast happened above (so the client can react),
    // now cut the user's streams. Reuses the eviction close path; no
    // heartbeat/lifecycle semantics are touched.
    if (event.eventType === 'user:disabled' && event.userId) {
      this.closeAllForUser(event.userId);
    }
  }

  getStats(): {
    totalConnections: number;
    uniqueUsers: number;
    connectionsByUser: Map<string, number>;
  } {
    const connectionsByUser = new Map<string, number>();
    for (const [userId, conns] of this.connections) {
      connectionsByUser.set(userId, conns.size);
    }
    return {
      totalConnections: this.connectionById.size,
      uniqueUsers: this.connections.size,
      connectionsByUser,
    };
  }

  async getGlobalStats(): Promise<{ total: number; uniqueUsers: number }> {
    try {
      return await this.eventBus.getConnectionStats();
    } catch {
      return {
        total: this.connectionById.size,
        uniqueUsers: this.connections.size,
      };
    }
  }

  async getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  > {
    try {
      return await this.eventBus.getInstanceStats();
    } catch {
      return [
        {
          instanceId: this.instanceId,
          connections: this.connectionById.size,
          lastSeen: new Date().toISOString(),
        },
      ];
    }
  }

  async shutdown(): Promise<void> {
    this.stopHeartbeat();

    for (const connection of this.connectionById.values()) {
      try {
        await this.sendToConnection(connection, {
          type: 'shutdown',
          message: 'Server is shutting down',
        });
      } catch {
        /* ignore */
      }
    }

    this.connections.clear();
    this.connectionById.clear();

    if (this.eventBusInitialized) {
      await this.eventBus.shutdown();
    }
  }

  private async sendPendingEvents(connection: SSEConnection): Promise<void> {
    try {
      const pendingEvents = await this.eventBus.getPendingEvents(
        connection.userId,
      );

      for (const event of pendingEvents) {
        await this.sendToConnection(connection, event);
      }
    } catch (error) {
      console.error(
        `[SSE] Failed to get pending events for ${connection.userId}:`,
        error,
      );
      try {
        await this.sendToConnection(connection, {
          type: 'system.pendingEventsFailed',
          message: 'Please refetch data',
          connectionId: connection.connectionId,
        });
      } catch {
        /* ignore */
      }
    }
  }

  private sanitizeEventForClient(event: SSEEvent): SSEEvent {
    const { userId: _u, sharedUserIds: _s, ...sanitized } = event;
    return sanitized as SSEEvent;
  }

  private async broadcastToAllConnectedUsers(event: SSEEvent): Promise<void> {
    // For a single event, per-connection ordering is irrelevant: fan out in
    // parallel (S-M3) so one backpressured client cannot head-of-line block
    // every connection behind it. Cross-event ordering is preserved by the
    // eventProcessingChain. Serialize the payload once (S-L2), not once per
    // connection.
    const message = JSON.stringify(event);
    const allConnections: SSEConnection[] = [];
    for (const [, userConnections] of this.connections) {
      allConnections.push(...userConnections);
    }
    await this.fanOut(allConnections, event, message);
  }

  private async broadcastToUser(
    userId: string,
    event: SSEEvent,
  ): Promise<void> {
    const userConnections = this.connections.get(userId);
    if (!userConnections || userConnections.size === 0) return;

    await this.fanOut([...userConnections], event, JSON.stringify(event));
  }

  /**
   * Parallel write to a set of connections; failed writes collect into the
   * dead set and are removed via the standard close path (same behavior the
   * old sequential loops had, minus the head-of-line blocking).
   */
  private async fanOut(
    connections: SSEConnection[],
    event: SSEEvent,
    message: string,
  ): Promise<void> {
    if (connections.length === 0) return;

    const deadConnections = new Set<SSEConnection>();

    await Promise.allSettled(
      connections.map(async (connection) => {
        try {
          await this.writeSerialized(connection, event, message);
          connection.lastActivity = new Date();
        } catch {
          deadConnections.add(connection);
        }
      }),
    );

    for (const connection of deadConnections) {
      this.removeConnection(connection.connectionId);
    }
  }

  private async sendToConnection(
    connection: SSEConnection,
    data: unknown,
  ): Promise<void> {
    await this.writeSerialized(
      connection,
      data as { eventType?: string; eventId?: string },
      JSON.stringify(data),
    );
  }

  private async writeSerialized(
    connection: SSEConnection,
    eventData: { eventType?: string; eventId?: string },
    message: string,
  ): Promise<void> {
    await connection.stream.writeSSE({
      data: message,
      event: eventData.eventType || 'message',
      id: eventData.eventId || String(Date.now()),
    });
  }

  private async sendHeartbeat(): Promise<void> {
    this.heartbeatCount++;
    const deadConnections = new Set<string>();
    const heartbeatTimeoutIds = new Set<string>();
    const now = Date.now();

    // Read client-liveness presence before any timeout decision. A present
    // key means the client pinged recently (idle-but-alive: someone is
    // viewing a solo budget with no events), so advance its marker and the
    // timeout check below treats the connection as fresh. Three-state:
    //   present  -> advance lastLivePresentAt
    //   absent   -> leave it (old clients that never ping fall through to the
    //               lastActivity check, i.e. unchanged 5-minute reap)
    //   read err -> indeterminate; skip timeout reaping this sweep (fail
    //               open). onAbort and heartbeat write failures still reap
    //               genuinely-gone connections.
    let timeoutReapEnabled = true;
    const livenessSnapshot = [...this.connectionById.values()];
    if (livenessSnapshot.length > 0) {
      try {
        const present = await this.eventBus.getLivenessPresence(
          livenessSnapshot.map((c) => c.livenessKey),
        );
        for (let i = 0; i < livenessSnapshot.length; i++) {
          if (present[i]) livenessSnapshot[i].lastLivePresentAt = new Date(now);
        }
      } catch (error) {
        timeoutReapEnabled = false;
        console.error(
          '[SSE] Liveness read failed; skipping timeout reap this sweep:',
          error,
        );
      }
    }

    for (const [connectionId, connection] of this.connectionById) {
      const lastSeen = Math.max(
        connection.lastActivity.getTime(),
        connection.lastLivePresentAt?.getTime() ?? 0,
      );
      if (timeoutReapEnabled && now - lastSeen > this.connectionTimeoutMs) {
        heartbeatTimeoutIds.add(connectionId);
        deadConnections.add(connectionId);
        continue;
      }

      try {
        await connection.stream.writeSSE({ event: 'heartbeat', data: '' });
      } catch {
        deadConnections.add(connectionId);
      }
    }

    for (const connectionId of deadConnections) {
      if (heartbeatTimeoutIds.has(connectionId)) {
        const conn = this.connectionById.get(connectionId);
        console.warn(
          JSON.stringify({
            message: '[SSE] Connection timed out (heartbeat)',
            reason: 'no activity within connectionTimeoutMs',
            userId: conn?.userId,
            connectionId,
            connectionAgeMs: conn ? now - conn.lastActivity.getTime() : null,
            connectionTimeoutMs: this.connectionTimeoutMs,
          }),
        );
      }
      this.removeConnection(connectionId);
    }

    if (this.heartbeatCount % 2 === 0) {
      this.eventBus
        .updateInstanceStats(this.instanceId, this.connectionById.size)
        .catch(() => {});

      // Periodic stats snapshot (every 2 heartbeats = ~60s). Emits even when idle
      // so diagnostic tools can see ambient state vs. spikes. Age is measured
      // from lastSeen (max of last event and last liveness ping), so an
      // idle-but-alive connection kept fresh by pings does not read as "old".
      let oldestAgeMs = 0;
      for (const conn of this.connectionById.values()) {
        const lastSeen = Math.max(
          conn.lastActivity.getTime(),
          conn.lastLivePresentAt?.getTime() ?? 0,
        );
        const age = now - lastSeen;
        if (age > oldestAgeMs) oldestAgeMs = age;
      }
      console.log(
        JSON.stringify({
          message: '[SSE] Stats snapshot',
          totalConnections: this.connectionById.size,
          uniqueUsers: this.connections.size,
          oldestConnectionAgeMs: oldestAgeMs,
          instanceId: this.instanceId,
        }),
      );
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatInterval) return;
    this.heartbeatInterval = globalThis.setInterval(
      () => this.sendHeartbeat(),
      this.heartbeatFrequencyMs,
    );
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      globalThis.clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  private findOldestConnection(
    connections: Set<SSEConnection>,
  ): SSEConnection | null {
    let oldest: SSEConnection | null = null;
    let oldestTime = Date.now();

    for (const conn of connections) {
      if (conn.lastActivity.getTime() < oldestTime) {
        oldestTime = conn.lastActivity.getTime();
        oldest = conn;
      }
    }

    return oldest;
  }
}
