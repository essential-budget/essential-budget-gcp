/**
 * Redis Service (Corrected)
 *
 * Manages Redis Pub/Sub connections for broadcasting events
 * across Cloud Run instances. Fixes memory leaks from original implementation.
 */
import Redis from 'ioredis';
import type { DataChangeEvent } from '../types/events';

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_AUTH_TOKEN, // From Secret Manager in production
  // Note: TLS disabled - Cloud Memorystore TLS can only be set at instance creation
  // AUTH alone is secure since Redis is on private VPC (traffic never leaves Google's network)
  lazyConnect: process.env.NODE_ENV === 'development',
};

export class RedisService {
  private static instance: RedisService;
  private publisher: Redis;
  private subscriber: Redis;
  private initialized = false;
  private subscribers = new Map<
    string,
    Set<(event: DataChangeEvent) => void>
  >();

  private constructor() {
    this.publisher = new Redis(REDIS_CONFIG);
    this.subscriber = new Redis(REDIS_CONFIG);

    this.publisher.on('error', (err) =>
      console.error('Redis publisher error:', err),
    );
    this.subscriber.on('error', (err) =>
      console.error('Redis subscriber error:', err),
    );
    this.publisher.on('reconnecting', () =>
      console.log('Redis publisher reconnecting...'),
    );
    this.subscriber.on('reconnecting', () =>
      console.log('Redis subscriber reconnecting...'),
    );

    // CORRECT: Attach a single 'message' listener in the constructor.
    this.subscriber.on('message', (channel, message) => {
      try {
        const event = JSON.parse(message) as DataChangeEvent;
        const handlers = this.subscribers.get(channel);
        if (handlers) {
          handlers.forEach((h) => h(event));
        }
      } catch (error) {
        console.error(
          `Failed to parse message from channel ${channel}:`,
          error,
        );
      }
    });
  }

  public static getInstance(): RedisService {
    if (!RedisService.instance) {
      RedisService.instance = new RedisService();
    }
    return RedisService.instance;
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      await this.publisher.ping();
      await this.subscriber.ping();
      console.log('Redis service initialized successfully');
      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Redis service:', error);
      throw error;
    }
  }

  /**
   * Check if Redis is healthy (can respond to ping)
   */
  public async isHealthy(): Promise<boolean> {
    try {
      const result = await this.publisher.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }

  /**
   * Get Redis status information
   */
  public isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Get the publisher Redis client for direct operations
   * Used by stats-redis.ts for counters, HLL, and caching
   */
  public getPublisher(): Redis {
    return this.publisher;
  }

  /**
   * Get Redis memory statistics
   */
  public async getMemoryStats(): Promise<{
    usedMemory: string;
    usedMemoryBytes: number;
    maxMemory: string;
    maxMemoryBytes: number;
    availableMemory: string;
    availableMemoryBytes: number;
    usagePercent: number;
  }> {
    if (!this.initialized) await this.initialize();

    const info = await this.publisher.info('memory');

    // Parse INFO memory output
    const parseBytes = (key: string): number => {
      const match = info.match(new RegExp(`${key}:(\\d+)`));
      return match ? parseInt(match[1], 10) : 0;
    };

    const formatBytes = (bytes: number): string => {
      if (bytes === 0) return '0 B';
      const mb = bytes / 1024 / 1024;
      if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
      return `${mb.toFixed(1)} MB`;
    };

    const usedMemoryBytes = parseBytes('used_memory');
    const maxMemoryBytes = parseBytes('maxmemory');

    // If maxmemory is 0, Redis has no limit (use total system memory estimate)
    // Cloud Memorystore Basic 1GB = 1073741824 bytes
    const effectiveMaxBytes = maxMemoryBytes > 0 ? maxMemoryBytes : 1073741824;
    const availableMemoryBytes = Math.max(
      0,
      effectiveMaxBytes - usedMemoryBytes,
    );
    const usagePercent = (usedMemoryBytes / effectiveMaxBytes) * 100;

    return {
      usedMemory: formatBytes(usedMemoryBytes),
      usedMemoryBytes,
      maxMemory: formatBytes(effectiveMaxBytes),
      maxMemoryBytes: effectiveMaxBytes,
      availableMemory: formatBytes(availableMemoryBytes),
      availableMemoryBytes,
      usagePercent: Math.round(usagePercent * 10) / 10,
    };
  }

  public async publish(channel: string, event: DataChangeEvent): Promise<void> {
    if (!this.initialized) await this.initialize();
    try {
      const message = JSON.stringify(event);
      await this.publisher.publish(channel, message);
    } catch (error) {
      console.error(`Failed to publish to channel ${channel}:`, error);
      throw error;
    }
  }

  public async subscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();

    // CORRECT: Only subscribe the client if it's the first handler for this channel.
    if (!this.subscribers.has(channel)) {
      this.subscribers.set(channel, new Set());
      await this.subscriber.subscribe(channel);
      console.log(`Subscribed to Redis channel: ${channel}`);
    }
    this.subscribers.get(channel)!.add(handler);
  }

  public async unsubscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    const handlers = this.subscribers.get(channel);
    if (!handlers) return;

    handlers.delete(handler);

    // CORRECT: If no more local handlers, unsubscribe the client from the Redis channel.
    if (handlers.size === 0) {
      this.subscribers.delete(channel);
      await this.subscriber.unsubscribe(channel);
      console.log(`Unsubscribed from Redis channel: ${channel}`);
    }
  }

  public static getBudgetChannel(budgetId: string): string {
    return `budget:${budgetId}`;
  }

  public static getUserChannel(userId: string): string {
    return `user:${userId}`;
  }

  public async shutdown(): Promise<void> {
    console.log('Shutting down Redis service...');
    this.subscriber.removeAllListeners();
    await this.publisher.quit();
    await this.subscriber.quit();
    console.log('Redis service shut down');
  }

  // ============================================
  // Pending Event Storage (Event Acknowledgment)
  // ============================================

  private readonly PENDING_EVENT_TTL = 300; // 5 minutes TTL for pending events

  /**
   * Store event until ACKed (5 minute TTL).
   * @param firebaseUid Firebase user ID (matches SSE connection routing)
   * @param eventId Unique event ID
   * @param event The event to store
   */
  async storePendingEvent(
    firebaseUid: string,
    eventId: string,
    event: DataChangeEvent,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `event:pending:${firebaseUid}:${eventId}`;
    await this.publisher.setex(
      key,
      this.PENDING_EVENT_TTL,
      JSON.stringify(event),
    );
  }

  /**
   * Remove ACKed events.
   * @param firebaseUid Firebase user ID (matches SSE connection routing)
   * @param eventIds Event IDs to acknowledge
   */
  async ackEvents(firebaseUid: string, eventIds: string[]): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (eventIds.length === 0) return;

    const keys = eventIds.map((id) => `event:pending:${firebaseUid}:${id}`);
    await this.publisher.del(...keys);
  }

  /**
   * Get pending events for reconnecting user.
   * NOTE: Uses SCAN instead of KEYS to avoid blocking Redis at scale.
   * @param firebaseUid Firebase user ID (matches SSE connection routing)
   */
  async getPendingEvents(firebaseUid: string): Promise<DataChangeEvent[]> {
    if (!this.initialized) await this.initialize();

    const pattern = `event:pending:${firebaseUid}:*`;
    const keys: string[] = [];

    // Use SCAN for production-safe key iteration
    let cursor = '0';
    do {
      const [newCursor, foundKeys] = await this.publisher.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100,
      );
      cursor = newCursor;
      keys.push(...foundKeys);
    } while (cursor !== '0');

    if (keys.length === 0) return [];

    const events = await this.publisher.mget(keys);
    return events
      .filter((e): e is string => e !== null)
      .map((e) => JSON.parse(e) as DataChangeEvent)
      .sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
  }

  // ============================================
  // SSE Connection Tracking (cross-instance)
  // ============================================

  private readonly CONNECTION_TTL = 60; // seconds - connections must refresh within this time

  /**
   * Register an SSE connection in Redis with TTL
   * Called when a new SSE connection is established
   */
  public async registerConnection(
    connectionId: string,
    userId: string,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `sse:conn:${connectionId}`;
    await this.publisher.set(key, userId, 'EX', this.CONNECTION_TTL);
  }

  /**
   * Refresh connection TTL (called on heartbeat)
   */
  public async refreshConnection(connectionId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `sse:conn:${connectionId}`;
    await this.publisher.expire(key, this.CONNECTION_TTL);
  }

  /**
   * Unregister an SSE connection from Redis
   * Called when connection is closed
   */
  public async unregisterConnection(connectionId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `sse:conn:${connectionId}`;
    await this.publisher.del(key);
  }

  /**
   * Get global SSE connection stats across all instances
   * Scans Redis for all active connections
   */
  public async getConnectionStats(): Promise<{
    total: number;
    uniqueUsers: number;
  }> {
    if (!this.initialized) await this.initialize();

    const users = new Set<string>();
    let total = 0;
    let cursor = '0';

    // SCAN through all connection keys
    do {
      const [nextCursor, keys] = await this.publisher.scan(
        cursor,
        'MATCH',
        'sse:conn:*',
        'COUNT',
        100,
      );
      cursor = nextCursor;

      if (keys.length > 0) {
        // Get all user IDs for these connections
        const userIds = await this.publisher.mget(...keys);
        for (const userId of userIds) {
          if (userId) {
            total++;
            users.add(userId);
          }
        }
      }
    } while (cursor !== '0');

    return {
      total,
      uniqueUsers: users.size,
    };
  }

  // ============================================
  // Instance Tracking (for monitoring)
  // ============================================

  private readonly INSTANCE_TTL = 90; // seconds - longer than heartbeat interval

  /**
   * Update instance stats in Redis
   * Called periodically by each instance to report its connection count
   */
  public async updateInstanceStats(
    instanceId: string,
    connectionCount: number,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `sse:instance:${instanceId}`;
    const value = JSON.stringify({
      connections: connectionCount,
      lastSeen: new Date().toISOString(),
    });
    await this.publisher.set(key, value, 'EX', this.INSTANCE_TTL);
  }

  /**
   * Get stats for all active instances
   */
  public async getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  > {
    if (!this.initialized) await this.initialize();

    const instances: Array<{
      instanceId: string;
      connections: number;
      lastSeen: string;
    }> = [];
    let cursor = '0';

    // SCAN through all instance keys
    do {
      const [nextCursor, keys] = await this.publisher.scan(
        cursor,
        'MATCH',
        'sse:instance:*',
        'COUNT',
        100,
      );
      cursor = nextCursor;

      if (keys.length > 0) {
        const values = await this.publisher.mget(...keys);
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i];
          const value = values[i];
          if (value) {
            try {
              const data = JSON.parse(value) as {
                connections: number;
                lastSeen: string;
              };
              const instanceId = key.replace('sse:instance:', '');
              instances.push({
                instanceId,
                connections: data.connections,
                lastSeen: data.lastSeen,
              });
            } catch {
              // Skip malformed data
            }
          }
        }
      }
    } while (cursor !== '0');

    // Sort by instance ID for consistent ordering
    instances.sort((a, b) => a.instanceId.localeCompare(b.instanceId));

    return instances;
  }
}

export const redisService = RedisService.getInstance();
