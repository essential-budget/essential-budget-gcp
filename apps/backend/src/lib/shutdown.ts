/**
 * Graceful shutdown orchestration.
 *
 * Extracted from index.ts so the teardown sequence is unit-testable in
 * isolation: index.ts boots the entire server on import (it has the listener and
 * a top-level `await`), so the handler can't be exercised from a test there.
 * index.ts stays the composition root - it owns the real singletons and
 * registers the OS signal handlers, and delegates only the ordered, idempotent
 * teardown to this module.
 */

export interface ShutdownDeps {
  /** Notify connected SSE clients and close their streams. */
  shutdownSse: () => Promise<void>;
  /** Stop the audit-flush worker from processing new batches. */
  stopAuditWorker: () => void;
  /** Flush any audit events still buffered; resolves with the count flushed. */
  flushAuditBuffer: () => Promise<number>;
  /** Quit the Redis connections (the event bus and stats client). */
  shutdownRedis: () => Promise<void>;
  /** Terminate the process. Injected so tests don't kill the runner. */
  exit: (code: number) => void;
  /** Info logger (defaults to console.log). */
  log?: (message: string) => void;
  /** Error logger (defaults to console.error). */
  logError?: (message: string, error: unknown) => void;
}

/**
 * Build an idempotent graceful-shutdown handler.
 *
 * Idempotency is the point. Each process *should* receive a single signal, but
 * the local dev runner (`concurrently --kill-others`) makes every backend
 * receive both the terminal's SIGINT and concurrently's follow-up SIGTERM, so
 * the handler fires twice. Without a guard the second pass tears down over the
 * Redis/SSE/audit connections the first pass already closed, spraying
 * "Connection is closed" errors on every Ctrl+C. Cloud Run sends one SIGTERM, so
 * the guard is purely defensive there - but defensively correct.
 *
 * Each step is isolated in its own try/catch so one failure cannot block the
 * rest. Redis is quit last, because the SSE shutdown above still uses the event
 * bus to unregister connections.
 */
export function createGracefulShutdown(
  deps: ShutdownDeps,
): (signal: string) => Promise<void> {
  const log = deps.log ?? ((message: string) => console.log(message));
  const logError =
    deps.logError ??
    ((message: string, error: unknown) => console.error(message, error));
  let started = false;

  return async function gracefulShutdown(signal: string): Promise<void> {
    if (started) {
      // A repeat signal (e.g. SIGINT from the terminal then SIGTERM from the
      // dev runner). The first pass owns the teardown; ignore this one.
      log(`${signal} received; shutdown already in progress, ignoring.`);
      return;
    }
    started = true;

    log(`\n${signal} received. Starting graceful shutdown...`);

    // Notify connected SSE clients (sends a 'shutdown' event so they reconnect
    // promptly to the next revision instead of waiting out a hard socket drop)
    // and close their streams.
    try {
      await deps.shutdownSse();
      log('[Shutdown] SSE connections closed');
    } catch (error) {
      logError('[Shutdown] SSE shutdown failed:', error);
    }

    // Stop the worker from processing new batches.
    deps.stopAuditWorker();

    // Flush any remaining events in the buffer.
    const flushed = await deps.flushAuditBuffer();
    log(`[Shutdown] Flushed ${flushed} remaining audit events`);

    // Quit Redis last: the SSE shutdown above still uses the event bus to
    // unregister connections.
    try {
      await deps.shutdownRedis();
      log('[Shutdown] Redis connections closed');
    } catch (error) {
      logError('[Shutdown] Redis shutdown failed:', error);
    }

    log('[Shutdown] Graceful shutdown complete');
    deps.exit(0);
  };
}
