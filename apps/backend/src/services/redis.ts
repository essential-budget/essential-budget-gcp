/**
 * Redis Service — thin wrapper around the library's RedisEventBus.
 *
 * Delegates core pub/sub, pending event storage, and connection/instance
 * tracking to RedisEventBus. Adds app-specific methods (memory stats, raw
 * publisher access for stats counters).
 *
 * All 18+ importers use `redisService` singleton — zero import path changes.
 */

import { RedisEventBus } from '@eb-app/sse-server';
import type { DataChangeEvent } from '../types/events';
import { buildRedisConfig } from './redis-config';
import { isSsePublishProxyEnabled, publishViaProxy } from './sse-publish-proxy';

// REDIS_DISABLED=1 (DB-only admin jobs) makes the pub/sub and lifecycle
// methods below no-ops; see redis-config.ts for the rationale.
const { disabled: REDIS_DISABLED, ...REDIS_CONFIG } = buildRedisConfig();

export class RedisService {
  private static instance: RedisService;
  private eventBus: RedisEventBus;

  private constructor() {
    this.eventBus = new RedisEventBus(REDIS_CONFIG);
  }

  public static getInstance(): RedisService {
    if (!RedisService.instance) {
      RedisService.instance = new RedisService();
    }
    return RedisService.instance;
  }

  // ── Lifecycle (delegated) ─────────────────────────────────────

  public async initialize(): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.initialize();
  }

  public async isHealthy(): Promise<boolean> {
    if (REDIS_DISABLED) return false;
    return this.eventBus.isHealthy();
  }

  public isInitialized(): boolean {
    return this.eventBus.isInitialized();
  }

  public getPublisher() {
    return this.eventBus.getPublisher();
  }

  public getEventBus(): RedisEventBus {
    return this.eventBus;
  }

  public async shutdown(): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.shutdown();
  }

  // ── Pub/Sub (delegated) ───────────────────────────────────────

  /**
   * Three transports, checked in this order:
   *
   * 1. PROXY, when SSE_PUBLISH_URL + SSE_PUBLISH_TOKEN are set. Scheduled
   *    jobs run in their own project and cannot reach Memorystore's private
   *    address, so they ask the API to publish for them. Checked FIRST
   *    because a job configured to proxy must never fall through to dialing a
   *    Redis it cannot see.
   * 2. NO-OP, when REDIS_DISABLED=1 (DB-only admin jobs).
   * 3. Redis directly, which is what the API server itself always does.
   *
   * Only the transport changes; subscribe, the connection lifecycle and the
   * heartbeat reaper are untouched. That separation is deliberate given how
   * much of this layer is incident-hardened.
   */
  public async publish(channel: string, event: DataChangeEvent): Promise<void> {
    if (isSsePublishProxyEnabled()) {
      return publishViaProxy(channel, event);
    }
    if (REDIS_DISABLED) return;
    return this.eventBus.publish(
      channel,
      event as unknown as import('@eb-app/sse-server').SSEEvent,
    );
  }

  public async subscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.subscribe(
      channel,
      handler as unknown as (
        event: import('@eb-app/sse-server').SSEEvent,
      ) => void,
    );
  }

  public async unsubscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.unsubscribe(
      channel,
      handler as unknown as (
        event: import('@eb-app/sse-server').SSEEvent,
      ) => void,
    );
  }

  // ── Pending Event Storage (delegated) ─────────────────────────

  async storePendingEvent(
    firebaseUid: string,
    eventId: string,
    event: DataChangeEvent,
  ): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.storePendingEvent(
      firebaseUid,
      eventId,
      event as unknown as import('@eb-app/sse-server').SSEEvent,
    );
  }

  async ackEvents(firebaseUid: string, eventIds: string[]): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.ackEvents(firebaseUid, eventIds);
  }

  async getPendingEvents(firebaseUid: string): Promise<DataChangeEvent[]> {
    if (REDIS_DISABLED) return [];
    const events = await this.eventBus.getPendingEvents(firebaseUid);
    return events as unknown as DataChangeEvent[];
  }

  // ── Connection Tracking (delegated) ───────────────────────────

  public async registerConnection(
    connectionId: string,
    userId: string,
  ): Promise<void> {
    return this.eventBus.registerConnection(connectionId, userId);
  }

  public async unregisterConnection(connectionId: string): Promise<void> {
    return this.eventBus.unregisterConnection(connectionId);
  }

  public async getConnectionStats(): Promise<{
    total: number;
    uniqueUsers: number;
  }> {
    return this.eventBus.getConnectionStats();
  }

  // ── Client Liveness (delegated) ───────────────────────────────

  /** Write a liveness presence key (SSE ping route). No-op when Redis is disabled. */
  public async setLiveness(key: string, ttlSeconds: number): Promise<void> {
    if (REDIS_DISABLED) return;
    return this.eventBus.setLiveness(key, ttlSeconds);
  }

  public async getLivenessPresence(keys: string[]): Promise<boolean[]> {
    if (REDIS_DISABLED) return keys.map(() => false);
    return this.eventBus.getLivenessPresence(keys);
  }

  // ── Instance Tracking (delegated) ─────────────────────────────

  public async updateInstanceStats(
    instanceId: string,
    connectionCount: number,
  ): Promise<void> {
    return this.eventBus.updateInstanceStats(instanceId, connectionCount);
  }

  public async getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  > {
    return this.eventBus.getInstanceStats();
  }

  // ── App-Specific Methods ──────────────────────────────────────

  public async getMemoryStats(): Promise<{
    usedMemory: string;
    usedMemoryBytes: number;
    maxMemory: string;
    maxMemoryBytes: number;
    availableMemory: string;
    availableMemoryBytes: number;
    usagePercent: number;
  }> {
    const publisher = this.eventBus.getPublisher();
    const info = await publisher.info('memory');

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
}

export const redisService = RedisService.getInstance();
