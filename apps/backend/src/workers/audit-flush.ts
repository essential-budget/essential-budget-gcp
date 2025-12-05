/**
 * Audit Buffer Flush Worker
 *
 * Background worker that periodically flushes buffered audit events
 * from Redis to PostgreSQL. Runs on a 1-second interval.
 *
 * Configuration:
 * - FLUSH_INTERVAL: 1000ms (1 second)
 * - BATCH_SIZE: 100 events per flush
 */

import { sql } from '../db/config';
import { statsRedisService, type AuditEvent } from '../services/stats-redis';

// Configuration
const FLUSH_INTERVAL = 1000; // 1 second
const BATCH_SIZE = 100; // Max events per flush

// Worker state
let flushInterval: ReturnType<typeof globalThis.setInterval> | null = null;
let isRunning = false;
let isProcessing = false;

/**
 * Flush buffered audit events to PostgreSQL
 */
async function flushAuditBuffer(): Promise<number> {
  // Prevent concurrent flushes
  if (isProcessing) return 0;
  isProcessing = true;

  try {
    // Get buffered events
    const events = await statsRedisService.getBufferedEvents(BATCH_SIZE);

    if (events.length === 0) {
      return 0;
    }

    // Batch insert to PostgreSQL
    await insertAuditEvents(events);

    // Remove processed events from buffer
    await statsRedisService.removeProcessedEvents(events.length);

    console.log(`[AuditFlush] Flushed ${events.length} events to PostgreSQL`);
    return events.length;
  } catch (error) {
    console.error('[AuditFlush] Error flushing audit buffer:', error);
    return 0;
  } finally {
    isProcessing = false;
  }
}

/**
 * Insert audit events into PostgreSQL
 */
async function insertAuditEvents(events: AuditEvent[]): Promise<void> {
  if (events.length === 0) return;

  // Map events to row format
  const rows = events.map((event) => ({
    id: event.id,
    user_id: event.userId || null,
    action: event.action,
    resource: event.resource || null,
    resource_id: event.resourceId || null,
    ip_address: event.ipAddress || null,
    user_agent: event.userAgent || null,
    correlation_id: event.correlationId || null,
    metadata: event.metadata ? JSON.stringify(event.metadata) : null,
    created_at: event.createdAt,
  }));

  // Use postgres.js bulk insert with ON CONFLICT to handle duplicates
  // (duplicates can occur if process crashes after insert but before removing from buffer)
  // sql-injection-ignore: postgres.js bulk insert helper with hardcoded column names (safe)
  await sql`
    INSERT INTO audit_logs ${sql(rows, 'id', 'user_id', 'action', 'resource', 'resource_id', 'ip_address', 'user_agent', 'correlation_id', 'metadata', 'created_at')} -- sql-injection-ignore: bulk insert helper
    ON CONFLICT (id) DO NOTHING
  `;
}

/**
 * Start the audit flush worker
 */
export function startAuditFlushWorker(): void {
  if (isRunning) {
    console.log('[AuditFlush] Worker already running');
    return;
  }

  isRunning = true;
  flushInterval = globalThis.setInterval(flushAuditBuffer, FLUSH_INTERVAL);
  console.log('[AuditFlush] Worker started (interval: 1s, batch: 100)');
}

/**
 * Stop the audit flush worker
 */
export function stopAuditFlushWorker(): void {
  if (!isRunning || !flushInterval) {
    return;
  }

  globalThis.clearInterval(flushInterval);
  flushInterval = null;
  isRunning = false;
  console.log('[AuditFlush] Worker stopped');
}

/**
 * Force flush remaining events (used during shutdown)
 */
export async function forceFlushAuditBuffer(): Promise<number> {
  let totalFlushed = 0;
  let flushed: number;

  // Keep flushing until buffer is empty
  do {
    flushed = await flushAuditBuffer();
    totalFlushed += flushed;
  } while (flushed > 0);

  return totalFlushed;
}

/**
 * Get worker status
 */
export function getAuditFlushWorkerStatus(): {
  isRunning: boolean;
  isProcessing: boolean;
} {
  return {
    isRunning,
    isProcessing,
  };
}
