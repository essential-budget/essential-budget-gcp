/**
 * Process telemetry — instruments the backend process to expose state that is
 * invisible in Cloud Run request logs.
 *
 * Motivation: the 2026-04-22 incident (see docs/production-incidents/)
 * showed that redeploying the same build consistently resolves the "Too many
 * requests" toast. This implies in-memory process state accumulates and resets
 * on restart. We do not know which piece of state. This module emits enough
 * telemetry that the next time the incident happens, we can compare healthy vs
 * degraded instances side-by-side.
 *
 * Emits `[TELEMETRY] Process snapshot` every 60 seconds with:
 *   - uptimeSec            — process uptime; correlates with "how long have I been accumulating"
 *   - heapUsedMB           — V8 heap in use; growth = memory leak
 *   - heapTotalMB          — V8 heap reserved
 *   - rssMB                — resident set size; growth = any allocation leak
 *   - inFlightRequests     — current HTTP handlers in progress (excludes SSE)
 *   - peakInFlightSince    — max in-flight observed since last snapshot
 *   - sseInFlight          — current SSE stream handlers in progress
 *   - timerDriftMs         — how late this snapshot fired vs expected; growth = event-loop backpressure
 */

import type { Context, Next } from 'hono';

const SNAPSHOT_INTERVAL_MS = 60_000;

let inFlightRequests = 0;
let peakInFlightSinceSnapshot = 0;
let sseInFlight = 0;

let lastSnapshotAt: number | null = null;
let snapshotTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Hono middleware — tracks in-flight request count. SSE streams are tracked
 * separately via {@link trackSseInFlight} because they hold slots for minutes
 * and would drown the non-SSE signal.
 */
export const processTelemetryMiddleware = async (
  c: Context,
  next: Next,
): Promise<void> => {
  const isSse = c.req.path === '/api/sse/stream';
  if (isSse) {
    await trackSseInFlight(next);
    return;
  }

  inFlightRequests++;
  if (inFlightRequests > peakInFlightSinceSnapshot) {
    peakInFlightSinceSnapshot = inFlightRequests;
  }
  try {
    await next();
  } finally {
    inFlightRequests--;
  }
};

async function trackSseInFlight(next: Next): Promise<void> {
  sseInFlight++;
  try {
    await next();
  } finally {
    sseInFlight--;
  }
}

function emitSnapshot(): void {
  const mem = process.memoryUsage();
  const now = Date.now();
  const expectedInterval = SNAPSHOT_INTERVAL_MS;
  const actualInterval =
    lastSnapshotAt === null ? expectedInterval : now - lastSnapshotAt;
  const timerDriftMs = actualInterval - expectedInterval;
  lastSnapshotAt = now;

  const snapshot = {
    message: '[TELEMETRY] Process snapshot',
    uptimeSec: Math.floor(process.uptime()),
    heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
    heapTotalMB: Math.round(mem.heapTotal / 1024 / 1024),
    rssMB: Math.round(mem.rss / 1024 / 1024),
    inFlightRequests,
    peakInFlightSince: peakInFlightSinceSnapshot,
    sseInFlight,
    timerDriftMs,
    instanceId: process.env.K_REVISION ?? 'local',
  };

  console.log(JSON.stringify(snapshot));

  peakInFlightSinceSnapshot = inFlightRequests;
}

/** Start the 60-second telemetry snapshot loop. Idempotent. */
export function startProcessTelemetry(): void {
  if (snapshotTimer) return;
  emitSnapshot(); // baseline at t=0 so we see startup state
  snapshotTimer = setInterval(emitSnapshot, SNAPSHOT_INTERVAL_MS);
}

/** For tests or graceful shutdown. */
export function stopProcessTelemetry(): void {
  if (snapshotTimer) {
    clearInterval(snapshotTimer);
    snapshotTimer = null;
  }
}
