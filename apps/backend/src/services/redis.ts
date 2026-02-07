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

const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_AUTH_TOKEN,
  lazyConnect: process.env.NODE_ENV === 'development',
};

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
    return this.eventBus.initialize();
  }

  public async isHealthy(): Promise<boolean> {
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
    return this.eventBus.shutdown();
  }

  // ── Pub/Sub (delegated) ───────────────────────────────────────

  public async publish(channel: string, event: DataChangeEvent): Promise<void> {
    return this.eventBus.publish(channel, event as unknown as import('@eb-app/sse-server').SSEEvent);
  }

  public async subscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    return this.eventBus.subscribe(
      channel,
      handler as unknown as (event: import('@eb-app/sse-server').SSEEvent) => void,
    );
  }

  public async unsubscribe(
    channel: string,
    handler: (event: DataChangeEvent) => void,
  ): Promise<void> {
    return this.eventBus.unsubscribe(
      channel,
      handler as unknown as (event: import('@eb-app/sse-server').SSEEvent) => void,
    );
  }

  // ── Pending Event Storage (delegated) ─────────────────────────

  async storePendingEvent(
    firebaseUid: string,
    eventId: string,
    event: DataChangeEvent,
  ): Promise<void> {
    return this.eventBus.storePendingEvent(
      firebaseUid,
      eventId,
      event as unknown as import('@eb-app/sse-server').SSEEvent,
    );
  }

  async ackEvents(firebaseUid: string, eventIds: string[]): Promise<void> {
    return this.eventBus.ackEvents(firebaseUid, eventIds);
  }

  async getPendingEvents(firebaseUid: string): Promise<DataChangeEvent[]> {
    const events = await this.eventBus.getPendingEvents(firebaseUid);
    return events as unknown as DataChangeEvent[];
  }

  // ── Connection Tracking (delegated) ───────────────────────────

  public async registerConnection(connectionId: string, userId: string): Promise<void> {
    return this.eventBus.registerConnection(connectionId, userId);
  }

  public async unregisterConnection(connectionId: string): Promise<void> {
    return this.eventBus.unregisterConnection(connectionId);
  }

  public async getConnectionStats(): Promise<{ total: number; uniqueUsers: number }> {
    return this.eventBus.getConnectionStats();
  }

  // ── Instance Tracking (delegated) ─────────────────────────────

  public async updateInstanceStats(instanceId: string, connectionCount: number): Promise<void> {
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
    const availableMemoryBytes = Math.max(0, effectiveMaxBytes - usedMemoryBytes);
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
