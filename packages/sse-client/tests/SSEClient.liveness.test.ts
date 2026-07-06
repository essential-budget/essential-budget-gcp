import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SSEClient } from '../src/sse/SSEClient';
import type { SSEClientConfig, SSETransportFn } from '../src/types';

/**
 * Liveness-ping scheduler tests. The transport is a controllable stub that
 * captures the client's onopen/onmessage callbacks and never resolves (keeps
 * the connection "open"), so the test can drive the exact server handshake:
 * onopen(ok) then a `connected` event carrying the connectionId.
 */

interface TransportHandlers {
  onopen: (r: { ok: boolean; status: number }) => void | Promise<void>;
  onmessage: (msg: { event?: string; data: string }) => void;
  onerror: (err: unknown) => void;
  onclose: () => void;
}

function makeClient(config?: Partial<SSEClientConfig>) {
  let handlers: TransportHandlers | null = null;
  const transport = vi.fn<SSETransportFn>((_, opts) => {
    handlers = opts as unknown as TransportHandlers;
    return new Promise<void>(() => {}); // never settles — connection stays open
  });
  const onLivenessPing = vi.fn(async () => {});
  const client = new SSEClient({
    url: 'https://api.example.com/api/sse/stream',
    auth: { getToken: async () => 'token' },
    transport,
    // Keep heartbeat staleness far away so it never disconnects mid-test.
    heartbeatIntervalMs: 10 * 60_000,
    heartbeatStaleThresholdMs: 10 * 60_000,
    onLivenessPing,
    livenessPingIntervalMs: 25_000,
    ...config,
  });
  return { client, transport, onLivenessPing, getHandlers: () => handlers! };
}

/** Drive connect -> transport -> onopen -> `connected` event with an id. */
async function open(
  client: SSEClient,
  getHandlers: () => TransportHandlers,
  connectionId?: string,
) {
  void client.connect();
  await vi.advanceTimersByTimeAsync(0); // flush getToken so transport is invoked
  const h = getHandlers();
  await h.onopen({ ok: true, status: 200 });
  h.onmessage({
    event: 'connected',
    data: JSON.stringify({ type: 'connected', connectionId }),
  });
}

describe('SSEClient liveness ping', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not ping before the connected event', async () => {
    const { client, onLivenessPing, getHandlers } = makeClient();
    void client.connect();
    await vi.advanceTimersByTimeAsync(0);
    // onopen fired but no `connected` event yet: connectionId is unset.
    await getHandlers().onopen({ ok: true, status: 200 });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(onLivenessPing).not.toHaveBeenCalled();
  });

  it('pings with the connection id once the connected event arrives', async () => {
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, 'uid_1_abc');

    expect(onLivenessPing).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(28_000); // past the max jittered interval
    expect(onLivenessPing).toHaveBeenCalledWith('uid_1_abc');
  });

  it('keeps pinging on the interval', async () => {
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, 'uid_1_abc');

    await vi.advanceTimersByTimeAsync(28_000);
    await vi.advanceTimersByTimeAsync(28_000);
    await vi.advanceTimersByTimeAsync(28_000);
    expect(onLivenessPing).toHaveBeenCalledTimes(3);
  });

  it('honors the jitter lower bound (~22.5s at random=0)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0); // jitter 0.9 -> 22500ms
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, 'uid_1_abc');

    await vi.advanceTimersByTimeAsync(22_499);
    expect(onLivenessPing).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onLivenessPing).toHaveBeenCalledTimes(1);
  });

  it('honors the jitter upper bound (~27.5s near random=1)', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999999); // jitter ~1.1 -> ~27499ms
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, 'uid_1_abc');

    await vi.advanceTimersByTimeAsync(22_499);
    expect(onLivenessPing).not.toHaveBeenCalled(); // never earlier than the min
    await vi.advanceTimersByTimeAsync(5_001); // total 27500
    expect(onLivenessPing).toHaveBeenCalledTimes(1);
  });

  it('stops pinging after disconnect', async () => {
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, 'uid_1_abc');

    await vi.advanceTimersByTimeAsync(28_000);
    expect(onLivenessPing).toHaveBeenCalledTimes(1);

    client.disconnect('tab-hidden');
    onLivenessPing.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onLivenessPing).not.toHaveBeenCalled();
  });

  it('skips the ping when the connected event carried no id', async () => {
    const { client, onLivenessPing, getHandlers } = makeClient();
    await open(client, getHandlers, undefined); // no connectionId in the event

    await vi.advanceTimersByTimeAsync(60_000);
    expect(onLivenessPing).not.toHaveBeenCalled();
  });

  it('a failing ping is inert: the loop continues and no reconnect happens', async () => {
    const onLivenessPing = vi.fn().mockRejectedValue(new Error('network blip'));
    const { client, transport, getHandlers } = makeClient({ onLivenessPing });
    await open(client, getHandlers, 'uid_1_abc');

    expect(transport).toHaveBeenCalledTimes(1); // initial connection

    await vi.advanceTimersByTimeAsync(28_000);
    expect(onLivenessPing).toHaveBeenCalledTimes(1);

    // Loop survives the rejection and pings again.
    await vi.advanceTimersByTimeAsync(28_000);
    expect(onLivenessPing).toHaveBeenCalledTimes(2);

    // A failed ping never reconnects (transport still called exactly once) and
    // never trips the breaker.
    expect(transport).toHaveBeenCalledTimes(1);
    expect(client.getCircuitBreaker().getState()).toBe('closed');
  });

  it('does nothing when no onLivenessPing callback is configured', async () => {
    const { client, getHandlers } = makeClient({ onLivenessPing: undefined });
    await open(client, getHandlers, 'uid_1_abc');
    // No callback -> no timer -> advancing time is a no-op (must not throw).
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.getConnectionId()).toBe('uid_1_abc');
  });
});
