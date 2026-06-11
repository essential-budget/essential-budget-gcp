import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  const transport =
    options.transport ?? vi.fn<SSETransportFn>(() => Promise.resolve());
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
          return getTokenCallCount === 1
            ? firstToken.promise
            : secondToken.promise;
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

  describe('circuit breaker half-open retry', () => {
    // Node's global navigator has no onLine property, which makes the
    // client's offline guard (!navigator.onLine) read as "offline" and skip
    // arming reconnect timers. Browsers always provide a boolean; stub one.
    beforeEach(() => {
      vi.stubGlobal('navigator', { onLine: true });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /**
     * Regression test for the breaker-open dead loop: scheduleReconnect()
     * used to return with NO timer armed when the breaker was open, so after
     * 3 quick failures (one brief server blip) an actively used visible tab
     * had no internal retry path left and sync stayed dead for the session.
     * The fix arms a single retry for when the breaker reaches half-open.
     */
    it('recovers after the breaker opens: retries once the cooldown elapses', async () => {
      vi.useFakeTimers();
      try {
        const transport = vi.fn<SSETransportFn>(() =>
          Promise.reject(new Error('server blip')),
        );
        const { client } = makeClient({
          getToken: () => Promise.resolve('token'),
          transport,
        });

        // Failure 1 schedules a backoff retry (~1s, jitter <= 1.3s)
        await client.connect();
        expect(transport).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(2_000);
        // Failure 2 schedules a backoff retry (~2s, jitter <= 2.6s)
        expect(transport).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(3_000);
        // Failure 3 opens the breaker (threshold 3)
        expect(transport).toHaveBeenCalledTimes(3);
        expect(client.getCircuitBreaker().getState()).toBe('open');

        // While the breaker cooldown (5 min) is running, no attempts happen
        await vi.advanceTimersByTimeAsync(60_000);
        expect(transport).toHaveBeenCalledTimes(3);

        // After cooldown + max jitter (3s), the armed retry fires and the
        // half-open breaker permits the attempt. Pre-fix this never happened.
        await vi.advanceTimersByTimeAsync(4 * 60_000 + 4_000);
        expect(transport).toHaveBeenCalledTimes(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it('arms the half-open retry when connect() itself is blocked by the open breaker', async () => {
      vi.useFakeTimers();
      try {
        const { client, transport } = makeClient({
          getToken: () => Promise.resolve('token'),
        });
        const breaker = client.getCircuitBreaker();
        breaker.onFailure();
        breaker.onFailure();
        breaker.onFailure();
        expect(breaker.getState()).toBe('open');

        // Blocked by the breaker: no attempt now, but a retry must be armed
        // (this is the path lifecycle callers hit while the breaker is open)
        await client.connect();
        expect(transport).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(5 * 60_000 + 4_000);
        expect(transport).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not stack half-open retry timers across repeated blocked connects', async () => {
      vi.useFakeTimers();
      try {
        const { client, transport } = makeClient({
          getToken: () => Promise.resolve('token'),
        });
        const breaker = client.getCircuitBreaker();
        breaker.onFailure();
        breaker.onFailure();
        breaker.onFailure();

        // Many blocked callers (mutations during an outage, lifecycle events)
        await client.connect();
        await client.connect();
        await client.connect();
        await client.connect();

        await vi.advanceTimersByTimeAsync(5 * 60_000 + 4_000);
        // Exactly one retry, not one per blocked caller
        expect(transport).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('connect() getToken-rejection supersede race', () => {
    /**
     * Regression test for the unguarded outer catch: if connect A's
     * getToken() rejects AFTER connect B superseded it, A's catch used to
     * null out B's abortController and schedule a reconnect. A later
     * connect() then passed the guard and opened a duplicate stream
     * alongside B's live one: the exact multi-stream Cloud Run cost
     * signature from the 2026-04-25 incident.
     */
    it('a rejected stale connect must not clobber the superseding live connection', async () => {
      const firstToken = deferred<string | null>();
      const secondToken = deferred<string | null>();
      let getTokenCallCount = 0;
      // Never-resolving transport keeps B's connection "live" so a state
      // clobber would be observable via the guard check below.
      const transport = vi.fn<SSETransportFn>(() => new Promise(() => {}));
      const { client } = makeClient({
        getToken: () => {
          getTokenCallCount++;
          return getTokenCallCount === 1
            ? firstToken.promise
            : secondToken.promise;
        },
        transport,
      });

      const first = client.connect();
      client.disconnect('test-supersede');
      const second = client.connect();
      void second; // never settles (transport never resolves)

      secondToken.resolve('token-2');
      // Let B reach its transport before A's rejection lands
      await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));

      firstToken.reject(new Error('transient auth failure'));
      await first; // must swallow the rejection and bail at the guard

      // B still owns the connection: a third connect() must short-circuit.
      // Pre-fix, A's catch nulled abortController and this opened stream #2.
      await client.connect();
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
