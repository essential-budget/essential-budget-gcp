import { describe, expect, it, vi } from 'vitest';
import { SSEClient } from '../src/sse/SSEClient';
import type { SSETransportFn } from '../src/types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeClient(options: {
  getToken: () => Promise<string | null>;
  transport?: SSETransportFn;
}) {
  // Default transport resolves immediately — simulates a connection that
  // opens and closes cleanly. Tests that need transport to never fire (because
  // re-entrancy/disconnect should bail first) override this with a never-
  // resolving promise so an unexpected transport call would cause a timeout.
  const transport = options.transport ?? vi.fn<SSETransportFn>(() => Promise.resolve());
  const client = new SSEClient({
    url: 'https://api.example.com/api/sse/stream',
    auth: { getToken: options.getToken },
    transport,
    heartbeatIntervalMs: 30_000,
    heartbeatStaleThresholdMs: 60_000,
  });
  return { client, transport };
}

describe('SSEClient', () => {
  describe('connect() race condition', () => {
    /**
     * The original 2026-04-24 production bug: multiple lifecycle handlers
     * (auth state change, visibility change, online event, mutation reconnect,
     * inactivity recovery) call connect() during the ~100ms window of
     * `await getToken()`. Without the fix, each call passes the guard and
     * opens its own SSE stream, pinning multiple Cloud Run instances.
     *
     * The fix assigns abortController BEFORE the await. This test fires the
     * race condition deliberately and verifies only one transport call is made.
     */
    it('opens exactly one connection when connect() is called concurrently many times', async () => {
      const tokenLookup = deferred<string | null>();
      const { client, transport } = makeClient({
        getToken: () => tokenLookup.promise,
      });

      // Five concurrent callers — simulates the five known racing call sites
      // (AppContext, useAppLifecycle inactivity/visibility/online,
      // MutationConfirmationTracker)
      const connects = [
        client.connect(),
        client.connect(),
        client.connect(),
        client.connect(),
        client.connect(),
      ];

      // Resolve the token; if the race fix is broken, all 5 callers race past
      // their guards (because abortController was still null) and each opens
      // its own transport.
      tokenLookup.resolve('token');
      await Promise.all(connects);

      expect(transport).toHaveBeenCalledTimes(1);
    });

    /**
     * Invariant test: if the AbortController assignment ever moves back below
     * the await, this test fails. A second connect() called synchronously
     * after the first must short-circuit at the guard — which only works if
     * the first call assigned abortController synchronously before its await.
     */
    it('blocks a second connect() called synchronously while the first is awaiting the token', async () => {
      const tokenLookup = deferred<string | null>();
      const { client, transport } = makeClient({
        getToken: () => tokenLookup.promise,
      });

      // First call begins (will await getToken). This call MUST set
      // abortController synchronously before yielding to the event loop.
      const first = client.connect();
      // Second call, made synchronously, should hit the guard and return.
      const second = client.connect();

      tokenLookup.resolve('token');
      await Promise.all([first, second]);

      expect(transport).toHaveBeenCalledTimes(1);
    });
  });

  describe('connect() re-entrancy', () => {
    it('does not open a connection after disconnecting during token lookup', async () => {
      const tokenLookup = deferred<string | null>();
      // Never-resolving transport — if connect() incorrectly proceeds past
      // the re-entrancy check, the test will hang and fail with a timeout.
      const transport = vi.fn<SSETransportFn>(() => new Promise(() => {}));
      const { client } = makeClient({
        getToken: () => tokenLookup.promise,
        transport,
      });

      const connectPromise = client.connect();
      client.disconnect('page-unload');
      tokenLookup.resolve('token');

      await connectPromise;

      expect(transport).not.toHaveBeenCalled();
    });

    /**
     * Supersession path: connect → disconnect → connect again, all while the
     * first connect's getToken() is still pending. The first call's
     * abortController gets aborted by disconnect; the second call creates a
     * new abortController. When the first call's token finally resolves, its
     * re-entrancy check (signal.aborted OR abortController !== currentAbortController)
     * must catch the supersession and bail out, leaving the second call as
     * the only one that opens a transport.
     */
    it('supersedes a stale connect when a new connect arrives after disconnect', async () => {
      const firstToken = deferred<string | null>();
      const secondToken = deferred<string | null>();
      let getTokenCallCount = 0;
      const { client, transport } = makeClient({
        getToken: () => {
          getTokenCallCount++;
          return getTokenCallCount === 1 ? firstToken.promise : secondToken.promise;
        },
      });

      // Start first connect (begins awaiting first token)
      const first = client.connect();
      // Disconnect — cancels first's abortController
      client.disconnect('test-supersede');
      // Start second connect (creates new abortController, begins awaiting second token)
      const second = client.connect();

      // Resolve both tokens; first should bail at re-entrancy check, second proceeds
      firstToken.resolve('token-1');
      secondToken.resolve('token-2');

      await Promise.all([first, second]);

      // Only the second connect should have actually opened a transport
      expect(transport).toHaveBeenCalledTimes(1);
    });
  });

  describe('connect() cleanup paths', () => {
    /**
     * If getToken() returns null (auth failure), the client must clean up
     * abortController and isConnecting so a subsequent connect() can succeed.
     * Without proper cleanup, the next connect() would hit the guard and
     * silently no-op forever.
     */
    it('cleans up state when getToken returns null, allowing a subsequent connect to succeed', async () => {
      let getTokenCallCount = 0;
      const { client, transport } = makeClient({
        getToken: () => {
          getTokenCallCount++;
          return Promise.resolve(getTokenCallCount === 1 ? null : 'token');
        },
      });

      // First connect: token is null, should clean up and bail
      await client.connect();
      expect(transport).not.toHaveBeenCalled();

      // Second connect: token resolves, should proceed
      await client.connect();
      expect(transport).toHaveBeenCalledTimes(1);
    });
  });
});
