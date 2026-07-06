/**
 * RedisEventBus - Redis-backed pub/sub + pending event storage.
 *
 * Implements the EventBus interface using Redis for:
 * - Pub/sub for cross-instance event delivery
 * - Pending event storage for guaranteed delivery on reconnect
 * - Connection tracking with TTL-based cleanup
 * - Instance stats for monitoring
 */

import Redis from 'ioredis';
import type { SSEEvent, EventBus, RedisConfig } from '../types.js';

export class RedisEventBus implements EventBus {
  private publisher: Redis;
  private subscriber: Redis;
  private initialized = false;
  private subscribers = new Map<string, Set<(event: SSEEvent) => void>>();

  private readonly pendingEventTtl: number;
  private readonly connectionTtl: number;
  private readonly instanceTtl: number;

  constructor(
    config: RedisConfig,
    options?: {
      pendingEventTtlSeconds?: number;
      connectionTtlSeconds?: number;
      instanceTtlSeconds?: number;
    },
  ) {
    this.publisher = new Redis(config);
    this.subscriber = new Redis(config);

    this.pendingEventTtl = options?.pendingEventTtlSeconds ?? 300;
    this.connectionTtl = options?.connectionTtlSeconds ?? 60;
    this.instanceTtl = options?.instanceTtlSeconds ?? 90;

    this.publisher.on('error', (err) =>
      console.error('Redis publisher error:', err),
    );
    this.subscriber.on('error', (err) =>
      console.error('Redis subscriber error:', err),
    );

    this.subscriber.on('message', (channel, message) => {
      try {
        const event = JSON.parse(message) as SSEEvent;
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

  async initialize(): Promise<void> {
    if (this.initialized) return;
    try {
      await this.publisher.ping();
      await this.subscriber.ping();
      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Redis:', error);
      throw error;
    }
  }

  async isHealthy(): Promise<boolean> {
    try {
      const result = await this.publisher.ping();
      return result === 'PONG';
    } catch {
      return false;
    }
  }

  async publish(channel: string, event: SSEEvent): Promise<void> {
    if (!this.initialized) await this.initialize();
    await this.publisher.publish(channel, JSON.stringify(event));
  }

  async subscribe(
    channel: string,
    handler: (event: SSEEvent) => void,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();

    if (!this.subscribers.has(channel)) {
      this.subscribers.set(channel, new Set());
      await this.subscriber.subscribe(channel);
    }
    this.subscribers.get(channel)!.add(handler);
  }

  async unsubscribe(
    channel: string,
    handler: (event: SSEEvent) => void,
  ): Promise<void> {
    const handlers = this.subscribers.get(channel);
    if (!handlers) return;

    handlers.delete(handler);

    if (handlers.size === 0) {
      this.subscribers.delete(channel);
      await this.subscriber.unsubscribe(channel);
    }
  }

  // === Pending Event Storage ===

  async storePendingEvent(
    userId: string,
    eventId: string,
    event: SSEEvent,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `event:pending:${userId}:${eventId}`;
    // Per-user index alongside the value key (S-H1): replay becomes
    // O(user's own backlog) instead of a full-keyspace SCAN. Pipelined so
    // both writes share one round-trip.
    const pipeline = this.publisher.pipeline();
    pipeline.setex(key, this.pendingEventTtl, JSON.stringify(event));
    pipeline.sadd(this.pendingIndexKey(userId), eventId);
    pipeline.expire(this.pendingIndexKey(userId), this.pendingEventTtl);
    await pipeline.exec();
  }

  async ackEvents(userId: string, eventIds: string[]): Promise<void> {
    if (!this.initialized) await this.initialize();
    if (eventIds.length === 0) return;
    const keys = eventIds.map((id) => `event:pending:${userId}:${id}`);
    const pipeline = this.publisher.pipeline();
    pipeline.del(...keys);
    pipeline.srem(this.pendingIndexKey(userId), ...eventIds);
    await pipeline.exec();
  }

  private pendingIndexKey(userId: string): string {
    return `event:pending:idx:${userId}`;
  }

  async getPendingEvents(userId: string): Promise<SSEEvent[]> {
    if (!this.initialized) await this.initialize();

    // Index-backed lookup (S-H1). The old full-keyspace SCAN ran on EVERY
    // connection establishment and its cost scaled with global pending
    // volume, spiking exactly during mass reconnects (deploys). Fallback to
    // SCAN only when the index set is absent (events stored by a pre-index
    // instance during a mixed-fleet deploy); remove the fallback once all
    // instances write the index.
    const eventIds = await this.publisher.smembers(
      this.pendingIndexKey(userId),
    );

    let keys: string[];
    if (eventIds.length > 0) {
      keys = eventIds.map((id) => `event:pending:${userId}:${id}`);
    } else {
      keys = await this.scanPendingKeys(userId);
      if (keys.length === 0) return [];
    }

    const events = await this.publisher.mget(keys);

    // Opportunistically drop index entries whose value keys expired (SETEX
    // TTL elapsed); keeps the set from accumulating dead ids.
    const expiredIds = eventIds.filter((_, i) => events[i] === null);
    if (expiredIds.length > 0) {
      this.publisher
        .srem(this.pendingIndexKey(userId), ...expiredIds)
        .catch(() => {
          /* best-effort cleanup */
        });
    }

    return events
      .filter((e): e is string => e !== null)
      .map((e) => JSON.parse(e) as SSEEvent)
      .sort(
        (a, b) =>
          new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      );
  }

  /** Legacy fallback for events stored before the per-user index existed. */
  private async scanPendingKeys(userId: string): Promise<string[]> {
    const pattern = `event:pending:${userId}:*`;
    const keys: string[] = [];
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

    return keys;
  }

  // === Connection Tracking ===

  async registerConnection(
    connectionId: string,
    userId: string,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    await this.publisher.set(
      `sse:conn:${connectionId}`,
      userId,
      'EX',
      this.connectionTtl,
    );
  }

  async refreshConnection(connectionId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    await this.publisher.expire(`sse:conn:${connectionId}`, this.connectionTtl);
  }

  async unregisterConnection(connectionId: string): Promise<void> {
    if (!this.initialized) await this.initialize();
    await this.publisher.del(`sse:conn:${connectionId}`);
  }

  // === Client Liveness ===

  /**
   * Write a liveness presence key. Value is a constant marker ('1'); only the
   * key's existence matters. Short TTL (set by caller, ~90s) so a client that
   * stops pinging is quickly indistinguishable from one that never pinged.
   */
  async setLiveness(key: string, ttlSeconds: number): Promise<void> {
    if (!this.initialized) await this.initialize();
    await this.publisher.set(key, '1', 'EX', ttlSeconds);
  }

  /**
   * Batch-read presence for liveness keys, index-aligned with the input.
   * MGET returns null for missing keys, so a non-null entry means present.
   * Propagates Redis errors so the reaper can fail open.
   */
  async getLivenessPresence(keys: string[]): Promise<boolean[]> {
    if (keys.length === 0) return [];
    if (!this.initialized) await this.initialize();
    const values = await this.publisher.mget(keys);
    return values.map((v) => v !== null);
  }

  async getConnectionStats(): Promise<{ total: number; uniqueUsers: number }> {
    if (!this.initialized) await this.initialize();

    const users = new Set<string>();
    let total = 0;
    let cursor = '0';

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
        const userIds = await this.publisher.mget(...keys);
        for (const userId of userIds) {
          if (userId) {
            total++;
            users.add(userId);
          }
        }
      }
    } while (cursor !== '0');

    return { total, uniqueUsers: users.size };
  }

  // === Instance Tracking ===

  async updateInstanceStats(
    instanceId: string,
    connectionCount: number,
  ): Promise<void> {
    if (!this.initialized) await this.initialize();
    const key = `sse:instance:${instanceId}`;
    const value = JSON.stringify({
      connections: connectionCount,
      lastSeen: new Date().toISOString(),
    });
    await this.publisher.set(key, value, 'EX', this.instanceTtl);
  }

  async getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  > {
    if (!this.initialized) await this.initialize();

    const instances: Array<{
      instanceId: string;
      connections: number;
      lastSeen: string;
    }> = [];
    let cursor = '0';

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
          if (values[i]) {
            try {
              const data = JSON.parse(values[i]!) as {
                connections: number;
                lastSeen: string;
              };
              instances.push({
                instanceId: keys[i].replace('sse:instance:', ''),
                connections: data.connections,
                lastSeen: data.lastSeen,
              });
            } catch {
              /* skip */
            }
          }
        }
      }
    } while (cursor !== '0');

    return instances.sort((a, b) => a.instanceId.localeCompare(b.instanceId));
  }

  // === Lifecycle ===

  /** Expose publisher for app-specific Redis operations */
  getPublisher(): Redis {
    return this.publisher;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  async shutdown(): Promise<void> {
    this.subscriber.removeAllListeners();
    await this.publisher.quit();
    await this.subscriber.quit();
  }
}
