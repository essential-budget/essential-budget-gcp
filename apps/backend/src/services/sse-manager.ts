/**
 * SSE Connection Manager — thin wrapper around the library.
 *
 * Adapts Hono's SSEStreamingApi to the library's StreamWriter interface.
 * All connection management, heartbeat, pending events, and Redis
 * pub/sub routing are handled by the library.
 *
 * Importers: sse.ts, stats.ts, auth.ts — zero import path changes.
 */

import {
  SSEConnectionManager as LibSSEConnectionManager,
  type StreamWriter,
} from '@eb-app/sse-server';
import type { DataChangeEventWithMetadata } from '../types/events';
import { redisService } from './redis';

export class SSEConnectionManager {
  private static instance: SSEConnectionManager;
  private manager: LibSSEConnectionManager;

  private constructor() {
    this.manager = new LibSSEConnectionManager(redisService.getEventBus(), {
      instanceId: process.env.K_REVISION || undefined,
    });
  }

  public static getInstance(): SSEConnectionManager {
    if (!SSEConnectionManager.instance) {
      SSEConnectionManager.instance = new SSEConnectionManager();
    }
    return SSEConnectionManager.instance;
  }

  addConnection(userId: string, stream: StreamWriter): string {
    return this.manager.addConnection(userId, stream);
  }

  removeConnection(connectionId: string): void {
    this.manager.removeConnection(connectionId);
  }

  getStats(): {
    totalConnections: number;
    uniqueUsers: number;
    connectionsByUser: Map<string, number>;
  } {
    return this.manager.getStats();
  }

  async getGlobalStats(): Promise<{ total: number; uniqueUsers: number }> {
    return this.manager.getGlobalStats();
  }

  async getInstanceStats(): Promise<
    Array<{ instanceId: string; connections: number; lastSeen: string }>
  > {
    return this.manager.getInstanceStats();
  }

  async handleDataChangeEvent(
    event: DataChangeEventWithMetadata,
  ): Promise<void> {
    return this.manager.handleDataChangeEvent(
      event as unknown as import('@eb-app/sse-server').SSEEventWithMetadata,
    );
  }

  async shutdown(): Promise<void> {
    return this.manager.shutdown();
  }
}

export const sseManager = SSEConnectionManager.getInstance();
