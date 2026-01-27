/**
 * SSE Connection Manager (Redis-backed)
 *
 * Manages SSE connections and broadcasts events from Redis Pub/Sub.
 * Subscribes to Redis 'data-changes' channel on startup to receive events from all instances.
 */

import { SSEStreamingApi } from 'hono/streaming';
import type {
  DataChangeEvent,
  DataChangeEventWithMetadata,
} from '../types/events';
import { redisService } from './redis';
import { retryWithBackoff } from '../utils/retryWithBackoff';

/**
 * Connection information
 */
interface SSEConnection {
  userId: string;
  stream: SSEStreamingApi;
  lastActivity: Date;
  connectionId: string;
}

/**
 * SSE Connection Manager singleton
 */
export class SSEConnectionManager {
  private static instance: SSEConnectionManager;

  // Map of userId to set of connections (users can have multiple tabs/devices)
  private connections = new Map<string, Set<SSEConnection>>();

  // Map of connection IDs to connections for quick lookup
  private connectionById = new Map<string, SSEConnection>();

  // Heartbeat interval
  private heartbeatInterval: ReturnType<typeof globalThis.setInterval> | null =
    null;

  // Connection timeout (5 minutes) - matches frontend's INACTIVITY_THRESHOLD_MS in useAppLifecycle.ts
  // This is a safety net - frontend should disconnect first, but if stream.onAbort()
  // doesn't fire reliably, this ensures cleanup after the same inactivity period.
  private readonly CONNECTION_TIMEOUT = 5 * 60 * 1000;

  // Heartbeat frequency (30 seconds)
  private readonly HEARTBEAT_FREQUENCY = 30 * 1000;

  // Max connections per user per instance (prevents runaway tab scenarios)
  // 5 is enough for: phone + laptop + tablet + 2 extra tabs
  private readonly MAX_CONNECTIONS_PER_USER = 5;

  // Heartbeat counter for throttling Redis stats updates
  private heartbeatCount = 0;

  // Redis subscription initialized flag
  private redisInitialized = false;

  // Unique instance ID (Cloud Run instance name or generated)
  private readonly instanceId: string;

  private constructor() {
    // Generate instance ID from Cloud Run revision or random ID for local dev
    // K_REVISION format: service-name-00001-xxx
    this.instanceId = process.env.K_REVISION || `local-${Math.random().toString(36).substring(2, 8)}`;

    // Start heartbeat
    this.startHeartbeat();

    // Initialize Redis subscription
    this.initializeRedisSubscription();
  }

  /**
   * Initialize Redis subscription to 'data-changes' channel
   * This replaces the Google Pub/Sub push endpoint
   */
  private async initializeRedisSubscription(): Promise<void> {
    if (this.redisInitialized) return;

    try {
      await redisService.initialize();

      // Subscribe to the main data changes channel
      // This handler receives ALL events and routes them to users
      await redisService.subscribe('data-changes', async (event: DataChangeEvent) => {
        // Wrap event in metadata format (same as Pub/Sub did)
        const eventWithMetadata: DataChangeEventWithMetadata = {
          event,
          metadata: {
            eventId: event.correlationId || `redis-${Date.now()}`,
            source: 'api',
            version: '1.0.0',
          },
        };

        // Route to users (same logic as before)
        await this.handleDataChangeEvent(eventWithMetadata);
      });

      this.redisInitialized = true;
      console.info('[SSE] Redis subscription initialized - instance will receive all events');
    } catch (error) {
      console.error('[SSE] Failed to initialize Redis subscription:', error);
      // Retry after 5 seconds
      setTimeout(() => this.initializeRedisSubscription(), 5000);
    }
  }

  /**
   * Get singleton instance
   */
  public static getInstance(): SSEConnectionManager {
    if (!SSEConnectionManager.instance) {
      SSEConnectionManager.instance = new SSEConnectionManager();
    }
    return SSEConnectionManager.instance;
  }

  /**
   * Find the oldest connection in a set (by lastActivity timestamp)
   */
  private findOldestConnection(connections: Set<SSEConnection>): SSEConnection | null {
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

  /**
   * Add a new SSE connection
   * Enforces per-user connection limit by closing oldest connection if exceeded
   * Sends any pending events from previous connection on reconnect
   */
  public addConnection(userId: string, stream: SSEStreamingApi): string {
    // Check user's existing connections and enforce limit
    const userConnections = this.connections.get(userId);
    if (userConnections && userConnections.size >= this.MAX_CONNECTIONS_PER_USER) {
      // Find and remove the oldest connection to make room
      const oldestConnection = this.findOldestConnection(userConnections);
      if (oldestConnection) {
        console.info(
          `[SSE] User ${userId} at connection limit (${this.MAX_CONNECTIONS_PER_USER}), closing oldest connection`,
        );
        this.removeConnection(oldestConnection.connectionId);
      }
    }

    const connectionId = `${userId}_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    const connection: SSEConnection = {
      userId,
      stream,
      lastActivity: new Date(),
      connectionId,
    };

    // Add to user's connections
    if (!this.connections.has(userId)) {
      this.connections.set(userId, new Set());
    }
    this.connections.get(userId)!.add(connection);

    // Add to connection ID map
    this.connectionById.set(connectionId, connection);

    // Register in Redis for cross-instance tracking
    redisService.registerConnection(connectionId, userId).catch((err) => {
      console.error('[SSE] Failed to register connection in Redis:', err);
    });

    // Send initial connection event
    this.sendToConnection(connection, {
      type: 'connected',
      timestamp: new Date().toISOString(),
      connectionId,
    });

    // Send any pending events from previous connection (with retry)
    // userId is firebaseUid - matches how events were stored
    this.sendPendingEvents(connection).catch((error) => {
      console.error(`[SSE] Failed to send pending events to ${userId}:`, error);
    });

    console.info(
      `[SSE] Connection established for user ${userId} (${connectionId})`,
    );
    console.info(`[SSE] Total connections (this instance): ${this.connectionById.size}`);

    return connectionId;
  }

  /**
   * Send pending events to a newly connected user
   * Called on reconnection to ensure guaranteed delivery
   */
  private async sendPendingEvents(connection: SSEConnection): Promise<void> {
    const { userId, connectionId } = connection;

    try {
      const pendingEvents = await retryWithBackoff(
        () => redisService.getPendingEvents(userId),
        { maxRetries: 3 }
      );

      if (pendingEvents.length > 0) {
        console.info(`[SSE] Sending ${pendingEvents.length} pending events to ${userId}`);

        for (const event of pendingEvents) {
          await this.sendToConnection(connection, event);
        }

        console.info(`[SSE] Sent ${pendingEvents.length} pending events to ${userId}`);
      }
    } catch (error) {
      // getPendingEvents failed after 3 retries
      console.error(`[SSE] Failed to get pending events for ${userId} after 3 retries:`, error);

      // Send special event to trigger client-side refetch
      try {
        await this.sendToConnection(connection, {
          type: 'system.pendingEventsFailed',
          message: 'Please refetch budget data',
          connectionId,
        });
      } catch (sendError) {
        console.error(`[SSE] Failed to send pendingEventsFailed event to ${connectionId}:`, sendError);
      }
    }
  }

  /**
   * Remove an SSE connection
   * This method is idempotent - safe to call multiple times for the same connectionId
   */
  public removeConnection(connectionId: string): void {
    const connection = this.connectionById.get(connectionId);
    if (!connection) {
      // Already removed - this is fine, just return silently
      return;
    }

    // Remove from user's connections
    const userConnections = this.connections.get(connection.userId);
    if (userConnections) {
      userConnections.delete(connection);
      if (userConnections.size === 0) {
        this.connections.delete(connection.userId);
      }
    }

    // Remove from connection ID map
    this.connectionById.delete(connectionId);

    // Unregister from Redis
    redisService.unregisterConnection(connectionId).catch((err) => {
      console.error('[SSE] Failed to unregister connection from Redis:', err);
    });

    console.info(
      `[SSE] Connection closed for user ${connection.userId} (${connectionId})`,
    );
    console.info(`[SSE] Total connections (this instance): ${this.connectionById.size}`);
  }

  /**
   * Add affected users to set from event
   * Extracted from 3 duplicate implementations
   */
  private addAffectedUsers(
    affectedUsers: Set<string>,
    userId?: string,
    sharedUserIds?: string[],
  ): void {
    if (userId && userId !== '') {
      affectedUsers.add(userId);
    }
    if (sharedUserIds) {
      for (const id of sharedUserIds) {
        if (id && id !== '') {
          affectedUsers.add(id);
        }
      }
    }
  }

  /**
   * Handle a data change event from Pub/Sub
   */
  public async handleDataChangeEvent(
    eventWithMetadata: DataChangeEventWithMetadata,
  ): Promise<void> {
    const event = eventWithMetadata.event;
    // console.log('!!! [BACKEND SSE] handleDataChangeEvent called:', event.eventType, event.operation);

    // Extract event metadata for acknowledgment system
    const eventMetadata = (event as { metadata?: { eventId?: string; skipPendingStorage?: boolean } }).metadata;
    const eventId = eventMetadata?.eventId;
    const skipPendingStorage = eventMetadata?.skipPendingStorage ?? false;

    // Strip userId from the event before sending to clients for privacy
    const sanitizedEvent = this.sanitizeEventForClient(event);

    // Check if this is a broadcast-to-all event (e.g., app updates)
    if (event.broadcastToAll) {
      await this.broadcastToAllConnectedUsers(sanitizedEvent);
      console.info(
        `[SSE] Broadcasted ${event.eventType} event to all connected users (${this.connections.size} unique users)`,
      );
      return;
    }

    // Determine affected users based on event type
    const affectedUsers = new Set<string>();

    // All event types use the same user collection logic:
    // - Add the triggering user (Firebase UID)
    // - Add any explicitly shared users
    this.addAffectedUsers(affectedUsers, event.userId, event.sharedUserIds);

    // Only broadcast if there are affected users
    if (affectedUsers.size === 0) {
      console.info(`[SSE] No users to broadcast ${event.eventType} event to`);
      return;
    }

    // Broadcast to all affected users
    for (const firebaseUid of affectedUsers) {
      // Store pending event for guaranteed delivery (unless public budget)
      // Uses firebaseUid - matches how connections are keyed
      if (!skipPendingStorage && eventId) {
        try {
          await redisService.storePendingEvent(firebaseUid, eventId, sanitizedEvent);
        } catch (error) {
          console.error(`[SSE] Failed to store pending event for user ${firebaseUid}:`, error);
          // Continue broadcasting even if pending storage fails
        }
      }

      await this.broadcastToUser(firebaseUid, sanitizedEvent);
    }

    console.info(
      `[SSE] Broadcasted ${event.eventType} event to ${affectedUsers.size} users`,
    );
  }

  /**
   * Broadcast an event to ALL connected users on this instance
   * Used for system-wide events like app updates
   */
  private async broadcastToAllConnectedUsers(
    event: DataChangeEvent,
  ): Promise<void> {
    console.info(`[SSE] Broadcasting to all connected users: ${event.eventType}`);

    const deadConnections = new Set<SSEConnection>();

    for (const [userId, userConnections] of this.connections) {
      for (const connection of userConnections) {
        try {
          console.info(
            `[SSE] Sending ${event.eventType} to user ${userId}, connection ${connection.connectionId}`,
          );
          await this.sendToConnection(connection, event);
          connection.lastActivity = new Date();
        } catch (error) {
          console.error(
            `[SSE] Failed to send to connection ${connection.connectionId}:`,
            error,
          );
          deadConnections.add(connection);
        }
      }
    }

    // Remove dead connections
    for (const connection of deadConnections) {
      this.removeConnection(connection.connectionId);
    }

    if (deadConnections.size > 0) {
      console.info(`[SSE] Removed ${deadConnections.size} dead connections during broadcast`);
    }
  }

  /**
   * Sanitize event data before sending to client
   * Removes userId and sharedUserIds to prevent privacy leaks
   */
  private sanitizeEventForClient(event: DataChangeEvent): DataChangeEvent {
    // Create a copy without userId and sharedUserIds
    const {
      userId: _userId,
      sharedUserIds: _sharedUserIds,
      ...sanitized
    } = event;
    return sanitized as DataChangeEvent;
  }

  /**
   * Broadcast an event to all connections for a user
   */
  private async broadcastToUser(
    userId: string,
    event: DataChangeEvent,
  ): Promise<void> {
    console.info(`[SSE] Broadcasting to user ${userId}: ${event.eventType}`);
    const userConnections = this.connections.get(userId);
    if (!userConnections || userConnections.size === 0) {
      // Log which users ARE connected for debugging
      const connectedUsers = Array.from(this.connections.keys());
      console.info(`[SSE] No connections found for user ${userId}. Connected users: [${connectedUsers.join(', ')}]`);
      return;
    }

    console.info(`[SSE] Broadcasting to ${userConnections.size} connections for user ${userId}`);

    const deadConnections = new Set<SSEConnection>();

    for (const connection of userConnections) {
      try {
        console.info(
          `[SSE] Sending event to connection ${connection.connectionId}`,
        );
        await this.sendToConnection(connection, event);
        connection.lastActivity = new Date();
      } catch (error) {
        // Failed to send to connection - mark as dead
        console.error(
          `[SSE] Failed to send to connection ${connection.connectionId}:`,
          error,
        );
        deadConnections.add(connection);
      }
    }

    // Remove dead connections
    for (const connection of deadConnections) {
      this.removeConnection(connection.connectionId);
    }
  }

  /**
   * Send data to a specific connection
   */
  private async sendToConnection(
    connection: SSEConnection,
    data: unknown,
  ): Promise<void> {
    const message = JSON.stringify(data);
    const eventData = data as { eventType?: string; eventId?: string };

    console.info('[SSE] Sending event:', {
      eventType: eventData.eventType,
      connectionId: connection.connectionId,
      userId: connection.userId,
      dataPreview: message.substring(0, 200)
    });

    await connection.stream.writeSSE({
      data: message,
      event: eventData.eventType || 'message',
      id: eventData.eventId || String(Date.now()),
    });
  }

  /**
   * Send heartbeat to all connections
   * Redis stats updated only every other heartbeat (60s) to reduce load
   */
  private async sendHeartbeat(): Promise<void> {
    this.heartbeatCount++;
    const deadConnections = new Set<string>();
    const now = Date.now();
    console.info(`[SSE] Heartbeat sent to ${this.connectionById.size} connections`);

    for (const [connectionId, connection] of this.connectionById) {
      // Check for timeout
      if (now - connection.lastActivity.getTime() > this.CONNECTION_TIMEOUT) {
        deadConnections.add(connectionId);
        continue;
      }

      try {
        await connection.stream.writeSSE({
          event: 'heartbeat',
          data: '',
        });
        // NOTE: We intentionally do NOT update lastActivity or refresh Redis TTL on heartbeat.
        //
        // Why: TCP/HTTP buffering means writes can "succeed" even when the client is gone.
        // Cloud Run's load balancer buffers data, so writeSSE() returns success even if
        // the client has closed their browser. This causes:
        // 1. lastActivity to keep updating → connection never times out
        // 2. Redis TTL to keep refreshing → stale connections persist in stats
        //
        // Solution: Only update lastActivity when sending REAL events (in broadcastToUser).
        // Let Redis keys expire naturally (60s TTL) if no real activity.
        // The CONNECTION_TIMEOUT (2 min) will clean up stale in-memory connections.
      } catch {
        // Connection is dead - write actually failed
        deadConnections.add(connectionId);
      }
    }

    // Remove dead connections
    for (const connectionId of deadConnections) {
      this.removeConnection(connectionId);
    }

    if (deadConnections.size > 0) {
      console.info(`[SSE] Removed ${deadConnections.size} dead connections`);
    }

    // Report instance stats to Redis only every other heartbeat (60s instead of 30s)
    // This reduces Redis operations by 50% while maintaining acceptable freshness
    if (this.heartbeatCount % 2 === 0) {
      redisService.updateInstanceStats(this.instanceId, this.connectionById.size).catch((err) => {
        console.error('[SSE] Failed to update instance stats in Redis:', err);
      });
    }
  }

  /**
   * Start the heartbeat interval
   */
  private startHeartbeat(): void {
    if (this.heartbeatInterval) {
      return;
    }

    this.heartbeatInterval = globalThis.setInterval(async () => {
      await this.sendHeartbeat();
    }, this.HEARTBEAT_FREQUENCY);
  }

  /**
   * Stop the heartbeat interval
   */
  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      globalThis.clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Get connection statistics (local instance only)
   */
  public getStats(): {
    totalConnections: number;
    uniqueUsers: number;
    connectionsByUser: Map<string, number>;
  } {
    const connectionsByUser = new Map<string, number>();

    for (const [userId, connections] of this.connections) {
      connectionsByUser.set(userId, connections.size);
    }

    return {
      totalConnections: this.connectionById.size,
      uniqueUsers: this.connections.size,
      connectionsByUser,
    };
  }

  /**
   * Get global connection statistics across all instances (from Redis)
   * Uses TTL-based keys so stale connections auto-expire
   */
  public async getGlobalStats(): Promise<{ total: number; uniqueUsers: number }> {
    try {
      return await redisService.getConnectionStats();
    } catch (err) {
      console.error('[SSE] Failed to get global stats from Redis:', err);
      // Fall back to local stats
      return {
        total: this.connectionById.size,
        uniqueUsers: this.connections.size,
      };
    }
  }

  /**
   * Get per-instance connection statistics across all instances (from Redis)
   * Each instance reports its stats with TTL, stale instances auto-expire
   */
  public async getInstanceStats(): Promise<Array<{ instanceId: string; connections: number; lastSeen: string }>> {
    try {
      return await redisService.getInstanceStats();
    } catch (err) {
      console.error('[SSE] Failed to get instance stats from Redis:', err);
      // Fall back to local instance only
      return [{
        instanceId: this.instanceId,
        connections: this.connectionById.size,
        lastSeen: new Date().toISOString(),
      }];
    }
  }

  /**
   * Broadcast a test event (development only)
   */
  public async broadcastTestEvent(userId: string): Promise<void> {
    if (process.env.NODE_ENV !== 'development') {
      throw new Error('Test events only available in development');
    }

    const testEvent: DataChangeEvent = {
      eventType: 'budget' as const,
      operation: 'updated' as const,
      userId,
      entityId: 'test-budget-123',
      data: {
        id: 'test-budget-123',
        nm: 'Test Budget (Updated)',
        cur: 'USD',
        sort: 0,
        upd: new Date().toISOString(),
      },
      timestamp: new Date().toISOString(),
    };

    await this.broadcastToUser(userId, testEvent);
    console.info(`[SSE] Broadcasted test event to user ${userId}`);
  }

  /**
   * Graceful shutdown
   */
  public async shutdown(): Promise<void> {
    console.info('[SSE] Shutting down SSE Connection Manager...');

    // Stop heartbeat
    this.stopHeartbeat();

    // Unsubscribe from Redis
    if (this.redisInitialized) {
      await redisService.shutdown();
    }

    // Close all connections
    for (const connection of this.connectionById.values()) {
      try {
        await this.sendToConnection(connection, {
          type: 'shutdown',
          message: 'Server is shutting down',
        });
      } catch {
        // Ignore errors during shutdown
      }
    }

    // Clear all connections
    this.connections.clear();
    this.connectionById.clear();

    console.info('[SSE] Connection Manager shut down');
  }
}

// Export singleton instance
export const sseManager = SSEConnectionManager.getInstance();
