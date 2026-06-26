import { describe, expect, test, mock } from 'bun:test';
import { createGracefulShutdown, type ShutdownDeps } from '../shutdown';

/**
 * Build a fully-mocked dependency set. Every step is a spy so each test can
 * assert call counts / ordering, and log/logError are spies so the suite stays
 * quiet and can assert on the failure path.
 */
function makeDeps(overrides: Partial<ShutdownDeps> = {}) {
  const deps = {
    shutdownSse: mock(async () => {}),
    stopAuditWorker: mock(() => {}),
    flushAuditBuffer: mock(async () => 0),
    shutdownRedis: mock(async () => {}),
    exit: mock((_code: number) => {}),
    log: mock((_message: string) => {}),
    logError: mock((_message: string, _error: unknown) => {}),
    ...overrides,
  };
  return deps;
}

describe('createGracefulShutdown', () => {
  test('runs the full teardown once and exits cleanly', async () => {
    const deps = makeDeps();
    const shutdown = createGracefulShutdown(deps);

    await shutdown('SIGINT');

    expect(deps.shutdownSse).toHaveBeenCalledTimes(1);
    expect(deps.stopAuditWorker).toHaveBeenCalledTimes(1);
    expect(deps.flushAuditBuffer).toHaveBeenCalledTimes(1);
    expect(deps.shutdownRedis).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
    expect(deps.logError).not.toHaveBeenCalled();
  });

  test('is idempotent under two near-simultaneous signals (the dev-runner case)', async () => {
    // Capture the log stream so we can assert on the ignored-signal notice
    // without reaching into the spy's internals.
    const messages: string[] = [];
    const deps = makeDeps({
      log: mock((message: string) => {
        messages.push(message);
      }),
    });
    const shutdown = createGracefulShutdown(deps);

    // SIGINT from the terminal and SIGTERM from concurrently --kill-others.
    await Promise.all([shutdown('SIGINT'), shutdown('SIGTERM')]);

    // The second signal must not tear down again over already-closed handles.
    expect(deps.shutdownSse).toHaveBeenCalledTimes(1);
    expect(deps.shutdownRedis).toHaveBeenCalledTimes(1);
    expect(deps.flushAuditBuffer).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
    // The ignored signal announces itself rather than failing silently.
    expect(
      messages.some((m) => m.includes('shutdown already in progress')),
    ).toBe(true);
  });

  test('a signal arriving after shutdown completes is also ignored', async () => {
    const deps = makeDeps();
    const shutdown = createGracefulShutdown(deps);

    await shutdown('SIGTERM');
    await shutdown('SIGINT');

    expect(deps.shutdownSse).toHaveBeenCalledTimes(1);
    expect(deps.shutdownRedis).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });

  test('an SSE shutdown failure is isolated: audit + Redis still run, process still exits', async () => {
    const deps = makeDeps({
      shutdownSse: mock(async () => {
        throw new Error('Connection is closed.');
      }),
    });
    const shutdown = createGracefulShutdown(deps);

    await shutdown('SIGTERM');

    expect(deps.logError).toHaveBeenCalledTimes(1);
    expect(deps.stopAuditWorker).toHaveBeenCalledTimes(1);
    expect(deps.flushAuditBuffer).toHaveBeenCalledTimes(1);
    expect(deps.shutdownRedis).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  test('a Redis shutdown failure is isolated: the process still exits', async () => {
    const deps = makeDeps({
      shutdownRedis: mock(async () => {
        throw new Error('Connection is closed.');
      }),
    });
    const shutdown = createGracefulShutdown(deps);

    await shutdown('SIGINT');

    expect(deps.logError).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  test('quits Redis only after SSE shutdown (the event bus is needed to unregister)', async () => {
    const order: string[] = [];
    const deps = makeDeps({
      shutdownSse: mock(async () => {
        order.push('sse');
      }),
      shutdownRedis: mock(async () => {
        order.push('redis');
      }),
    });
    const shutdown = createGracefulShutdown(deps);

    await shutdown('SIGINT');

    expect(order).toEqual(['sse', 'redis']);
  });
});
