import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  EventBus,
  SSEEvent,
  SSEEventWithMetadata,
  StreamWriter,
} from '../src/types.js';
import { SSEConnectionManager } from '../src/core/SSEConnectionManager.js';
import { livenessKey } from '../src/core/liveness.js';

function createMockEventBus(): EventBus {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    publish: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn().mockResolvedValue(undefined),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
    storePendingEvent: vi.fn().mockResolvedValue(undefined),
    ackEvents: vi.fn().mockResolvedValue(undefined),
    getPendingEvents: vi.fn().mockResolvedValue([]),
    registerConnection: vi.fn().mockResolvedValue(undefined),
    refreshConnection: vi.fn().mockResolvedValue(undefined),
    unregisterConnection: vi.fn().mockResolvedValue(undefined),
    getConnectionStats: vi.fn().mockResolvedValue({ total: 0, uniqueUsers: 0 }),
    setLiveness: vi.fn().mockResolvedValue(undefined),
    getLivenessPresence: vi.fn(async (keys: string[]) => keys.map(() => false)),
    updateInstanceStats: vi.fn().mockResolvedValue(undefined),
    getInstanceStats: vi.fn().mockResolvedValue([]),
    isHealthy: vi.fn().mockResolvedValue(true),
    shutdown: vi.fn().mockResolvedValue(undefined),
  };
}

function createMockStream(): StreamWriter {
  return {
    writeSSE: vi.fn().mockResolvedValue(undefined),
    onAbort: vi.fn(),
  };
}

function createMockEvent(overrides?: Partial<SSEEvent>): SSEEvent {
  return {
    eventType: 'budget.updated',
    operation: 'update',
    entityId: 'entity-123',
    timestamp: new Date().toISOString(),
    correlationId: 'corr-abc',
    ...overrides,
  };
}

function createEventWithMetadata(
  event: SSEEvent,
  metadataOverrides?: Partial<SSEEventWithMetadata['metadata']>,
): SSEEventWithMetadata {
  return {
    event,
    metadata: {
      eventId: event.correlationId || `bus-${Date.now()}`,
      source: 'api',
      version: '1.0.0',
      ...metadataOverrides,
    },
  };
}

/** Create a manager with heartbeats effectively disabled (very long interval). */
function createManager(
  mockEventBus: EventBus,
  configOverrides?: Record<string, unknown>,
): SSEConnectionManager {
  return new SSEConnectionManager(mockEventBus, {
    heartbeatFrequencyMs: 999_999_999,
    instanceId: 'test-instance',
    ...configOverrides,
  });
}

describe('SSEConnectionManager', () => {
  let mockEventBus: EventBus;
  let manager: SSEConnectionManager;

  beforeEach(() => {
    vi.useFakeTimers();
    mockEventBus = createMockEventBus();
    manager = createManager(mockEventBus);
  });

  afterEach(async () => {
    await manager.shutdown();
    vi.useRealTimers();
  });

  describe('addConnection', () => {
    it('returns a connection ID string', () => {
      const stream = createMockStream();
      const connectionId = manager.addConnection('user-1', stream);

      expect(typeof connectionId).toBe('string');
      expect(connectionId.length).toBeGreaterThan(0);
    });

    it('returns unique connection IDs for each call', () => {
      const id1 = manager.addConnection('user-1', createMockStream());
      const id2 = manager.addConnection('user-1', createMockStream());

      expect(id1).not.toBe(id2);
    });

    it('sends a "connected" event to the stream', () => {
      const stream = createMockStream();
      const connectionId = manager.addConnection('user-1', stream);

      expect(stream.writeSSE).toHaveBeenCalled();
      const firstCall = vi.mocked(stream.writeSSE).mock.calls[0][0];
      const parsedData = JSON.parse(firstCall.data);

      expect(parsedData.type).toBe('connected');
      expect(parsedData.connectionId).toBe(connectionId);
      expect(parsedData.timestamp).toBeDefined();
    });

    it('calls eventBus.registerConnection', () => {
      const stream = createMockStream();
      const connectionId = manager.addConnection('user-1', stream);

      expect(mockEventBus.registerConnection).toHaveBeenCalledWith(
        connectionId,
        'user-1',
      );
    });

    it('handles a rejected "connected" write without an unhandled rejection and removes the connection', async () => {
      // The connected write is fire-and-forget; if the client disconnects
      // between addConnection and the write, the promise rejects. Unhandled,
      // that rejection terminates the process under Node (USE_HTTP2 staging).
      const stream: StreamWriter = {
        writeSSE: vi.fn().mockRejectedValue(new Error('client went away')),
        onAbort: vi.fn(),
      };

      expect(() => manager.addConnection('user-1', stream)).not.toThrow();

      // Let the rejected write's catch handler run
      await vi.advanceTimersByTimeAsync(0);

      const stats = manager.getStats();
      expect(stats.totalConnections).toBe(0);
    });

    it('calls sendPendingEvents (getPendingEvents on eventBus)', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      // Let the async sendPendingEvents resolve
      await vi.advanceTimersByTimeAsync(0);

      expect(mockEventBus.getPendingEvents).toHaveBeenCalledWith('user-1');
    });

    it('sends pending events to the new connection', async () => {
      const pendingEvent: SSEEvent = createMockEvent({ entityId: 'pending-1' });
      vi.mocked(mockEventBus.getPendingEvents).mockResolvedValue([
        pendingEvent,
      ]);

      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      await vi.advanceTimersByTimeAsync(0);

      // First call is 'connected', second should be the pending event
      const calls = vi.mocked(stream.writeSSE).mock.calls;
      expect(calls.length).toBeGreaterThanOrEqual(2);

      const pendingData = JSON.parse(calls[1][0].data);
      expect(pendingData.entityId).toBe('pending-1');
    });
  });

  describe('removeConnection', () => {
    it('removes the connection from stats', () => {
      const stream = createMockStream();
      const connectionId = manager.addConnection('user-1', stream);

      expect(manager.getStats().totalConnections).toBe(1);

      manager.removeConnection(connectionId);

      expect(manager.getStats().totalConnections).toBe(0);
    });

    it('calls eventBus.unregisterConnection', () => {
      const stream = createMockStream();
      const connectionId = manager.addConnection('user-1', stream);

      manager.removeConnection(connectionId);

      expect(mockEventBus.unregisterConnection).toHaveBeenCalledWith(
        connectionId,
      );
    });

    it('removes user from stats when their last connection is removed', () => {
      const connectionId = manager.addConnection('user-1', createMockStream());

      expect(manager.getStats().uniqueUsers).toBe(1);

      manager.removeConnection(connectionId);

      expect(manager.getStats().uniqueUsers).toBe(0);
    });

    it('keeps user in stats when they still have other connections', () => {
      const id1 = manager.addConnection('user-1', createMockStream());
      manager.addConnection('user-1', createMockStream());

      expect(manager.getStats().totalConnections).toBe(2);
      expect(manager.getStats().uniqueUsers).toBe(1);

      manager.removeConnection(id1);

      expect(manager.getStats().totalConnections).toBe(1);
      expect(manager.getStats().uniqueUsers).toBe(1);
    });

    it('is a no-op for unknown connection IDs', () => {
      manager.removeConnection('nonexistent-id');
      expect(mockEventBus.unregisterConnection).not.toHaveBeenCalled();
    });
  });

  describe('max connections per user', () => {
    it('evicts the oldest connection when limit is reached', async () => {
      const managerWithLimit = createManager(mockEventBus, {
        maxConnectionsPerUser: 2,
      });

      const stream1 = createMockStream();
      const id1 = managerWithLimit.addConnection('user-1', stream1);

      // Advance time so the second connection is newer
      vi.advanceTimersByTime(100);

      const stream2 = createMockStream();
      managerWithLimit.addConnection('user-1', stream2);

      expect(managerWithLimit.getStats().totalConnections).toBe(2);

      // Adding a 3rd connection should evict the oldest (id1)
      vi.advanceTimersByTime(100);
      const stream3 = createMockStream();
      managerWithLimit.addConnection('user-1', stream3);

      expect(managerWithLimit.getStats().totalConnections).toBe(2);

      // The oldest connection (id1) should be gone
      expect(mockEventBus.unregisterConnection).toHaveBeenCalledWith(id1);

      await managerWithLimit.shutdown();
    });
  });

  describe('getStats', () => {
    it('returns correct counts for empty manager', () => {
      const stats = manager.getStats();

      expect(stats.totalConnections).toBe(0);
      expect(stats.uniqueUsers).toBe(0);
      expect(stats.connectionsByUser.size).toBe(0);
    });

    it('returns correct counts with connections', () => {
      manager.addConnection('user-1', createMockStream());
      manager.addConnection('user-1', createMockStream());
      manager.addConnection('user-2', createMockStream());

      const stats = manager.getStats();

      expect(stats.totalConnections).toBe(3);
      expect(stats.uniqueUsers).toBe(2);
      expect(stats.connectionsByUser.get('user-1')).toBe(2);
      expect(stats.connectionsByUser.get('user-2')).toBe(1);
    });
  });

  describe('handleDataChangeEvent', () => {
    it('sends event to the correct userId', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      const event = createMockEvent({
        userId: 'user-1',
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      // writeSSE is called once for 'connected', then once for the data event
      const calls = vi.mocked(stream.writeSSE).mock.calls;
      expect(calls.length).toBeGreaterThanOrEqual(2);

      const sentData = JSON.parse(calls[calls.length - 1][0].data);
      expect(sentData.eventType).toBe('budget.updated');
      expect(sentData.entityId).toBe('entity-123');
    });

    it('does not send event to a different user', async () => {
      const stream1 = createMockStream();
      const stream2 = createMockStream();
      manager.addConnection('user-1', stream1);
      manager.addConnection('user-2', stream2);

      const event = createMockEvent({
        userId: 'user-1',
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      // stream2 should only have the initial 'connected' call
      expect(vi.mocked(stream2.writeSSE).mock.calls).toHaveLength(1);
    });

    it('sends event to sharedUserIds', async () => {
      const stream1 = createMockStream();
      const stream2 = createMockStream();
      manager.addConnection('user-1', stream1);
      manager.addConnection('user-2', stream2);

      const event = createMockEvent({
        userId: 'user-1',
        sharedUserIds: ['user-2'],
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      // Both streams should receive the event (beyond the initial 'connected')
      expect(
        vi.mocked(stream1.writeSSE).mock.calls.length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        vi.mocked(stream2.writeSSE).mock.calls.length,
      ).toBeGreaterThanOrEqual(2);
    });

    it('sends event with broadcastToAll to all connected users', async () => {
      const stream1 = createMockStream();
      const stream2 = createMockStream();
      const stream3 = createMockStream();
      manager.addConnection('user-1', stream1);
      manager.addConnection('user-2', stream2);
      manager.addConnection('user-3', stream3);

      const event = createMockEvent({
        broadcastToAll: true,
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      // All three streams should have 2+ calls: connected + broadcast
      expect(
        vi.mocked(stream1.writeSSE).mock.calls.length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        vi.mocked(stream2.writeSSE).mock.calls.length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        vi.mocked(stream3.writeSSE).mock.calls.length,
      ).toBeGreaterThanOrEqual(2);
    });

    it('does nothing when no userId or sharedUserIds and not broadcastToAll', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      const event = createMockEvent({
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      // No userId, no sharedUserIds, no broadcastToAll
      delete (event as Record<string, unknown>).userId;
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      // Only the initial 'connected' call
      expect(vi.mocked(stream.writeSSE).mock.calls).toHaveLength(1);
    });

    it('stores pending events via eventBus when eventId exists and skipPendingStorage is false', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      const event = createMockEvent({
        userId: 'user-1',
        metadata: { eventId: 'evt-store-me' },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      expect(mockEventBus.storePendingEvent).toHaveBeenCalledWith(
        'user-1',
        'evt-store-me',
        expect.objectContaining({ eventType: 'budget.updated' }),
      );
    });

    it('does not store pending events when skipPendingStorage is true', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      const event = createMockEvent({
        userId: 'user-1',
        metadata: { eventId: 'evt-skip', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      expect(mockEventBus.storePendingEvent).not.toHaveBeenCalled();
    });

    it('sanitizes event by removing userId and sharedUserIds before sending to client', async () => {
      const stream = createMockStream();
      manager.addConnection('user-1', stream);

      const event = createMockEvent({
        userId: 'user-1',
        sharedUserIds: ['user-2'],
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      const calls = vi.mocked(stream.writeSSE).mock.calls;
      const lastCall = calls[calls.length - 1][0];
      const sentData = JSON.parse(lastCall.data);

      expect(sentData.userId).toBeUndefined();
      expect(sentData.sharedUserIds).toBeUndefined();
    });
  });

  describe('dead connection handling', () => {
    it('removes dead connections on write failure during broadcast', async () => {
      const goodStream = createMockStream();
      const badStream = createMockStream();
      vi.mocked(badStream.writeSSE)
        .mockResolvedValueOnce(undefined) // 'connected' succeeds
        .mockRejectedValue(new Error('Connection closed'));

      manager.addConnection('user-1', goodStream);
      manager.addConnection('user-2', badStream);

      expect(manager.getStats().totalConnections).toBe(2);

      const event = createMockEvent({
        broadcastToAll: true,
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      expect(manager.getStats().totalConnections).toBe(1);
      expect(manager.getStats().uniqueUsers).toBe(1);
    });

    it('removes dead connections on write failure during user broadcast', async () => {
      const goodStream = createMockStream();
      const badStream = createMockStream();
      vi.mocked(badStream.writeSSE)
        .mockResolvedValueOnce(undefined) // 'connected' succeeds
        .mockRejectedValue(new Error('Connection closed'));

      manager.addConnection('user-1', goodStream);
      manager.addConnection('user-1', badStream);

      expect(manager.getStats().totalConnections).toBe(2);

      const event = createMockEvent({
        userId: 'user-1',
        metadata: { eventId: 'evt-1', skipPendingStorage: true },
      });
      const eventWithMetadata = createEventWithMetadata(event);

      await manager.handleDataChangeEvent(eventWithMetadata);

      expect(manager.getStats().totalConnections).toBe(1);
    });
  });

  describe('shutdown', () => {
    it('sends shutdown event to all connections', async () => {
      const stream1 = createMockStream();
      const stream2 = createMockStream();
      manager.addConnection('user-1', stream1);
      manager.addConnection('user-2', stream2);

      await manager.shutdown();

      const stream1Calls = vi.mocked(stream1.writeSSE).mock.calls;
      const lastStream1Call = stream1Calls[stream1Calls.length - 1][0];
      const shutdownData1 = JSON.parse(lastStream1Call.data);
      expect(shutdownData1.type).toBe('shutdown');

      const stream2Calls = vi.mocked(stream2.writeSSE).mock.calls;
      const lastStream2Call = stream2Calls[stream2Calls.length - 1][0];
      const shutdownData2 = JSON.parse(lastStream2Call.data);
      expect(shutdownData2.type).toBe('shutdown');
    });

    it('clears all connections', async () => {
      manager.addConnection('user-1', createMockStream());
      manager.addConnection('user-2', createMockStream());

      expect(manager.getStats().totalConnections).toBe(2);

      await manager.shutdown();

      expect(manager.getStats().totalConnections).toBe(0);
      expect(manager.getStats().uniqueUsers).toBe(0);
    });

    it('calls eventBus.shutdown when eventBus was initialized', async () => {
      // Let the initializeEventBus resolve
      await vi.advanceTimersByTimeAsync(0);

      await manager.shutdown();

      expect(mockEventBus.shutdown).toHaveBeenCalled();
    });

    it('does not throw if a stream fails during shutdown', async () => {
      const badStream = createMockStream();
      vi.mocked(badStream.writeSSE)
        .mockResolvedValueOnce(undefined) // 'connected' succeeds
        .mockRejectedValue(new Error('Stream broken'));

      manager.addConnection('user-1', badStream);

      // Should not throw
      await expect(manager.shutdown()).resolves.toBeUndefined();
    });
  });

  describe('heartbeat', () => {
    it('sends heartbeat events at the configured interval', async () => {
      const managerWithHeartbeat = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
      });

      const stream = createMockStream();
      managerWithHeartbeat.addConnection('user-1', stream);

      // Clear previous calls from addConnection
      vi.mocked(stream.writeSSE).mockClear();

      // Advance past one heartbeat interval
      await vi.advanceTimersByTimeAsync(1000);

      const heartbeatCalls = vi
        .mocked(stream.writeSSE)
        .mock.calls.filter((call) => call[0].event === 'heartbeat');
      expect(heartbeatCalls.length).toBe(1);

      await managerWithHeartbeat.shutdown();
    });

    it('removes timed-out connections during heartbeat', async () => {
      const managerWithTimeout = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 2000,
      });

      const stream = createMockStream();
      managerWithTimeout.addConnection('user-1', stream);

      expect(managerWithTimeout.getStats().totalConnections).toBe(1);

      // Advance past the timeout
      await vi.advanceTimersByTimeAsync(3000);

      expect(managerWithTimeout.getStats().totalConnections).toBe(0);

      await managerWithTimeout.shutdown();
    });
  });

  describe('liveness-aware reaping (idle-but-alive clients)', () => {
    it('reads liveness keys via the event bus during the heartbeat sweep', async () => {
      const mgr = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 60_000,
      });
      const id = mgr.addConnection('user-1', createMockStream());

      await vi.advanceTimersByTimeAsync(1000);

      expect(mockEventBus.getLivenessPresence).toHaveBeenCalledWith([
        livenessKey(id, 'user-1'),
      ]);
      await mgr.shutdown();
    });

    it('keeps an idle connection alive while its liveness key is present', async () => {
      // No real events (solo idle budget) but the client keeps pinging, so
      // the key is always present. lastActivity never advances, yet the
      // connection must survive well past the reap timeout.
      vi.mocked(mockEventBus.getLivenessPresence).mockImplementation(
        async (keys) => keys.map(() => true),
      );
      const mgr = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 2000,
      });
      mgr.addConnection('user-1', createMockStream());

      await vi.advanceTimersByTimeAsync(10_000); // 5x the timeout

      expect(mgr.getStats().totalConnections).toBe(1);
      await mgr.shutdown();
    });

    it('still reaps a connection whose liveness key is absent (old client)', async () => {
      // Default mock reports all keys absent — an old client that never pings.
      // Behavior must be identical to the pre-liveness reap.
      const mgr = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 2000,
      });
      mgr.addConnection('user-1', createMockStream());

      await vi.advanceTimersByTimeAsync(3000);

      expect(mgr.getStats().totalConnections).toBe(0);
      await mgr.shutdown();
    });

    it('skips timeout reaping for the sweep when the liveness read errors (fail open)', async () => {
      vi.mocked(mockEventBus.getLivenessPresence).mockRejectedValue(
        new Error('redis read failed'),
      );
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mgr = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 2000,
      });
      mgr.addConnection('user-1', createMockStream());

      // Past the timeout across several sweeps: an indeterminate read must not
      // be treated as "client gone".
      await vi.advanceTimersByTimeAsync(6000);

      expect(mgr.getStats().totalConnections).toBe(1);
      consoleSpy.mockRestore();
      await mgr.shutdown();
    });

    it('advances liveness only for the present connection (MGET index alignment)', async () => {
      const mgr = createManager(mockEventBus, {
        heartbeatFrequencyMs: 1000,
        connectionTimeoutMs: 2000,
      });
      const aliveId = mgr.addConnection('user-1', createMockStream());
      mgr.addConnection('user-2', createMockStream());

      const aliveKey = livenessKey(aliveId, 'user-1');
      vi.mocked(mockEventBus.getLivenessPresence).mockImplementation(
        async (keys) => keys.map((k) => k === aliveKey),
      );

      await vi.advanceTimersByTimeAsync(5000);

      const stats = mgr.getStats();
      // user-1 keeps pinging -> kept; user-2 absent + stale -> reaped.
      expect(stats.connectionsByUser.get('user-1')).toBe(1);
      expect(stats.connectionsByUser.has('user-2')).toBe(false);
      await mgr.shutdown();
    });
  });

  describe('instanceId', () => {
    it('uses provided instanceId from config', () => {
      expect(manager.instanceId).toBe('test-instance');
    });

    it('generates an instanceId when not provided', () => {
      const managerNoId = createManager(mockEventBus, {
        instanceId: undefined,
      });
      // It should fall through to the random generation since we don't have K_REVISION env var set
      expect(typeof managerNoId.instanceId).toBe('string');
      expect(managerNoId.instanceId.length).toBeGreaterThan(0);
    });
  });

  describe('initializeEventBus', () => {
    it('calls eventBus.initialize and subscribe', async () => {
      // Let the async initializeEventBus call resolve
      await vi.advanceTimersByTimeAsync(0);

      expect(mockEventBus.initialize).toHaveBeenCalled();
      expect(mockEventBus.subscribe).toHaveBeenCalledWith(
        'data-changes',
        expect.any(Function),
      );
    });

    it('retries initialization on failure', async () => {
      const failingBus = createMockEventBus();
      vi.mocked(failingBus.initialize)
        .mockRejectedValueOnce(new Error('Connection refused'))
        .mockResolvedValueOnce(undefined);

      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      const retryManager = createManager(failingBus);

      // Let first attempt fail
      await vi.advanceTimersByTimeAsync(0);
      expect(failingBus.initialize).toHaveBeenCalledTimes(1);

      // Advance past the 5s retry delay
      await vi.advanceTimersByTimeAsync(5000);
      expect(failingBus.initialize).toHaveBeenCalledTimes(2);

      consoleSpy.mockRestore();
      await retryManager.shutdown();
    });
  });
  describe('closeAllForUser / user:disabled handling', () => {
    function createClosableStream(): StreamWriter & {
      close: ReturnType<typeof vi.fn>;
    } {
      return {
        writeSSE: vi.fn().mockResolvedValue(undefined),
        onAbort: vi.fn(),
        close: vi.fn(),
      } as unknown as StreamWriter & { close: ReturnType<typeof vi.fn> };
    }

    it('closes every connection of the target user and no others', () => {
      const bannedA = createClosableStream();
      const bannedB = createClosableStream();
      const bystander = createClosableStream();
      manager.addConnection('banned-user', bannedA);
      manager.addConnection('banned-user', bannedB);
      manager.addConnection('other-user', bystander);

      manager.closeAllForUser('banned-user');

      expect(bannedA.close).toHaveBeenCalledTimes(1);
      expect(bannedB.close).toHaveBeenCalledTimes(1);
      expect(bystander.close).not.toHaveBeenCalled();

      const stats = manager.getStats();
      expect(stats.totalConnections).toBe(1);
      expect(stats.connectionsByUser.has('banned-user')).toBe(false);
      expect(stats.connectionsByUser.get('other-user')).toBe(1);
    });

    it('is a no-op for a user with no connections', () => {
      expect(() => manager.closeAllForUser('ghost-user')).not.toThrow();
    });

    it('user:disabled event delivers to the client BEFORE the stream closes', async () => {
      const stream = createClosableStream();
      manager.addConnection('banned-user', stream);

      const order: string[] = [];
      (stream.writeSSE as ReturnType<typeof vi.fn>).mockImplementation(
        async () => {
          order.push('write');
        },
      );
      stream.close.mockImplementation(() => {
        order.push('close');
      });

      const event = createMockEvent({
        eventType: 'user:disabled',
        userId: 'banned-user',
      });
      await manager.handleDataChangeEvent(
        createEventWithMetadata(event, { skipPendingStorage: true }),
      );

      expect(order).toEqual(['write', 'close']);
      expect(manager.getStats().totalConnections).toBe(0);
      // skipPendingStorage means no pending-event write for the banned user.
      expect(mockEventBus.storePendingEvent).not.toHaveBeenCalled();
    });

    it('user:disabled for a user connected elsewhere leaves local connections alone', async () => {
      const stream = createClosableStream();
      manager.addConnection('other-user', stream);

      const event = createMockEvent({
        eventType: 'user:disabled',
        userId: 'banned-user',
      });
      await manager.handleDataChangeEvent(
        createEventWithMetadata(event, { skipPendingStorage: true }),
      );

      expect(stream.close).not.toHaveBeenCalled();
      expect(manager.getStats().totalConnections).toBe(1);
    });
  });
  describe('cross-event FIFO ordering (S-M3)', () => {
    it('a slow write for event 1 cannot let event 2 overtake it', async () => {
      // This test exercises real async interleaving; the suite-wide fake
      // timers would stall vi.waitFor and the stalled-write timeout.
      vi.useRealTimers();
      // Grab the bus subscribe handler the manager registered.
      await vi.waitFor(() => {
        expect(mockEventBus.subscribe).toHaveBeenCalled();
      });
      const handler = (mockEventBus.subscribe as ReturnType<typeof vi.fn>).mock
        .calls[0][1] as (event: SSEEvent) => Promise<void>;

      const received: string[] = [];
      let resolveFirstWrite: (() => void) | undefined;
      const stream: StreamWriter = {
        writeSSE: vi.fn().mockImplementation(async (msg: { data: string }) => {
          const parsed = JSON.parse(msg.data) as { correlationId?: string };
          if (parsed.correlationId === 'ev-1' && !resolveFirstWrite) {
            // First event's write stalls (backpressured client) until released.
            await new Promise<void>((resolve) => {
              resolveFirstWrite = resolve;
            });
          }
          // Ignore the connection-established welcome write; only track events.
          if (parsed.correlationId?.startsWith('ev-')) {
            received.push(parsed.correlationId);
          }
        }),
        onAbort: vi.fn(),
      };
      manager.addConnection('user-1', stream);

      const ev1 = createMockEvent({
        correlationId: 'ev-1',
        userId: 'user-1',
      });
      const ev2 = createMockEvent({
        correlationId: 'ev-2',
        userId: 'user-1',
      });

      // Publish back-to-back without awaiting: pre-FIFO these processed
      // concurrently and ev-2 would land while ev-1 was stalled.
      const p1 = handler(ev1);
      const p2 = handler(ev2);

      // Give ev-2 every chance to overtake while ev-1 is stalled.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(received).toEqual([]);

      resolveFirstWrite!();
      await Promise.all([p1, p2]);

      expect(received).toEqual(['ev-1', 'ev-2']);
    });
  });
});
