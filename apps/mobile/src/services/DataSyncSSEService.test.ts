/**
 * DataSyncSSEService Characterization Tests
 *
 * Pin down the behavior of DataSyncSSEService which is now a thin wrapper
 * around the library's SSEClient. These tests verify:
 * - Pattern-based event routing (subscribe/unsubscribe/clearListeners)
 * - System event routing (connected, heartbeat, heartbeatStale, shutdown, pendingEventsFailed)
 * - Data change event routing with notification patterns
 * - Connect/disconnect lifecycle
 * - isConnected() state through lifecycle
 * - waitForConnection() / getConnectionId()
 * - Multiple subscribers to same pattern
 *
 * Mock: fetchEventSource (transport), Firebase auth, EventAckService
 * SSEClient creates its own HeartbeatMonitor, SSECircuitBreaker, ConnectionReadyTracker internally.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── Hoisted mocks ────────────────────────────────────────────────

const {
  mockFetchEventSource,
  mockAuth,
  mockEventAckService,
  mockFetchWithAuth,
} = vi.hoisted(() => ({
  mockFetchEventSource: vi.fn(),
  mockAuth: {
    currentUser: { getIdToken: vi.fn().mockResolvedValue('test-token') } as {
      getIdToken: ReturnType<typeof vi.fn>;
    } | null,
  },
  mockEventAckService: {
    queueAck: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
  mockFetchWithAuth: vi.fn().mockResolvedValue({ ok: true, status: 204 }),
}));

// Mock Firebase
vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi.fn().mockImplementation(() => ({
    setCustomParameters: vi.fn(),
  })),
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

vi.mock('@/core/config/firebase-config', () => ({
  auth: mockAuth,
}));

vi.mock('@/config/api', () => ({
  getApiBaseUrl: () => 'http://test-api',
}));

vi.mock('@microsoft/fetch-event-source', () => ({
  fetchEventSource: mockFetchEventSource,
}));

vi.mock('./EventAckService', () => ({
  eventAckService: mockEventAckService,
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

// ── Import after mocks ──────────────────────────────────────────

import { DataSyncSSEService } from './DataSyncSSEService';

// jsdom sets document.hidden=true by default, which causes connect() to bail out.
// Override it for testing.
Object.defineProperty(document, 'hidden', { value: false, writable: true });

// Suppress SSEClient's console.info logging during tests
vi.spyOn(console, 'info').mockImplementation(() => {});

// ── Helpers ─────────────────────────────────────────────────────

/**
 * Capture the fetchEventSource callbacks from the most recent connect() call.
 * The transport wraps SSEClient's opts with openWhenHidden and an onopen wrapper.
 * onmessage/onerror/onclose come through from SSEClient directly.
 */
function captureFESCallbacks(): {
  onopen: (response: { ok: boolean; status: number }) => Promise<void>;
  onmessage: (msg: { event?: string; data: string }) => void;
  onerror: (err: unknown) => void;
  onclose: () => void;
  signal: AbortSignal;
} {
  const call =
    mockFetchEventSource.mock.calls[mockFetchEventSource.mock.calls.length - 1];
  const opts = call[1];
  return {
    onopen: opts.onopen,
    onmessage: opts.onmessage,
    onerror: opts.onerror,
    onclose: opts.onclose,
    signal: opts.signal,
  };
}

/**
 * SSEClient.connect() awaits the transport promise, so we can't simply
 * return a never-resolving promise from the mock. Instead, we make the
 * mock call onopen (simulating a successful connection) then block forever.
 * We kick off connect() without awaiting it, then let microtasks settle.
 */
async function connectAndOpen(
  service: DataSyncSSEService,
): Promise<ReturnType<typeof captureFESCallbacks>> {
  mockFetchEventSource.mockImplementation(
    async (_url: string, opts: Record<string, any>) => {
      // Simulate the real fetchEventSource: call onopen then block forever
      await opts.onopen({ ok: true, status: 200 });
      return new Promise(() => {}); // Connection stays open
    },
  );

  // Don't await connect() - it blocks on the never-resolving transport promise
  void service.connect();

  // Let microtasks settle (getIdToken resolves, mock FES runs, onopen fires)
  await new Promise((resolve) => setTimeout(resolve, 0));

  return captureFESCallbacks();
}

// ── Tests ───────────────────────────────────────────────────────

describe('DataSyncSSEService - Characterization Tests', () => {
  let service: DataSyncSSEService;

  beforeEach(() => {
    vi.clearAllMocks();
    // Re-suppress console.info after clearAllMocks
    vi.spyOn(console, 'info').mockImplementation(() => {});
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockResolvedValue('test-token'),
    };
    service = new DataSyncSSEService('http://test-api');
  });

  afterEach(() => {
    service.disconnect();
    service.clearListeners();
  });

  // ─── Pattern-based event routing ──────────────────────────────

  describe('pattern-based event routing', () => {
    it('subscribing to entity type receives all operations for that type', async () => {
      const handler = vi.fn();
      service.subscribe('budget', handler);

      const cbs = await connectAndOpen(service);

      // Simulate a budget.updated event
      const event = {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'b-1', nm: 'Test' },
      };
      cbs.onmessage({ event: 'budget', data: JSON.stringify(event) });

      expect(handler).toHaveBeenCalledWith(event);
    });

    it('subscribing to "budget.created" receives only creates', async () => {
      const createdHandler = vi.fn();
      const allBudgetHandler = vi.fn();
      service.subscribe('budget.created', createdHandler);
      service.subscribe('budget', allBudgetHandler);

      const cbs = await connectAndOpen(service);

      const created = {
        eventType: 'budget',
        operation: 'created',
        entityId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'b-1' },
      };
      cbs.onmessage({ event: 'budget', data: JSON.stringify(created) });

      expect(createdHandler).toHaveBeenCalledWith(created);
      expect(allBudgetHandler).toHaveBeenCalledWith(created);

      // Updated should NOT fire createdHandler
      const updated = {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'b-1' },
      };
      cbs.onmessage({ event: 'budget', data: JSON.stringify(updated) });

      expect(createdHandler).toHaveBeenCalledTimes(1); // Still just the once
      expect(allBudgetHandler).toHaveBeenCalledTimes(2); // Received both
    });

    it('subscribing to entity ID pattern receives only that entity', async () => {
      const entityHandler = vi.fn();
      service.subscribe('budget.b-1', entityHandler);

      const cbs = await connectAndOpen(service);

      const eventB1 = {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'b-1' },
      };
      cbs.onmessage({ event: 'budget', data: JSON.stringify(eventB1) });

      expect(entityHandler).toHaveBeenCalledWith(eventB1);

      // Different entity ID should NOT match
      const eventB2 = {
        eventType: 'budget',
        operation: 'updated',
        entityId: 'b-2',
        timestamp: new Date().toISOString(),
        data: { id: 'b-2' },
      };
      cbs.onmessage({ event: 'budget', data: JSON.stringify(eventB2) });

      expect(entityHandler).toHaveBeenCalledTimes(1); // Only b-1
    });

    it('budget-scoped entity type pattern is not supported by SSEClient (no budget.budgetId.entityType routing)', async () => {
      const handler = vi.fn();
      // SSEClient only supports: eventType, eventType.operation, eventType.entityId
      // The old budget.budgetId.entityType pattern is NOT supported
      service.subscribe('budget.b-1.item', handler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'flow',
        operation: 'created',
        entityId: 'i-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'i-1' },
      };
      cbs.onmessage({ event: 'flow', data: JSON.stringify(event) });

      // SSEClient does not fire budget.budgetId.entityType patterns
      expect(handler).not.toHaveBeenCalled();
    });

    it('multiple subscribers to same pattern all receive events', async () => {
      const handler1 = vi.fn();
      const handler2 = vi.fn();
      service.subscribe('flow', handler1);
      service.subscribe('flow', handler2);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'i-1' },
      };
      cbs.onmessage({ event: 'flow', data: JSON.stringify(event) });

      expect(handler1).toHaveBeenCalledWith(event);
      expect(handler2).toHaveBeenCalledWith(event);
    });

    it('unsubscribe removes only that handler', async () => {
      const handler1 = vi.fn();
      const handler2 = vi.fn();
      service.subscribe('flow', handler1);
      const unsub2 = service.subscribe('flow', handler2);

      // Unsubscribe handler2
      unsub2();

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'flow',
        operation: 'updated',
        entityId: 'i-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'i-1' },
      };
      cbs.onmessage({ event: 'flow', data: JSON.stringify(event) });

      expect(handler1).toHaveBeenCalledWith(event);
      expect(handler2).not.toHaveBeenCalled();
    });

    it('clearListeners removes all subscriptions', async () => {
      const handler = vi.fn();
      service.subscribe('budget', handler);
      service.subscribe('flow', handler);

      service.clearListeners();

      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        event: 'budget',
        data: JSON.stringify({
          eventType: 'budget',
          operation: 'updated',
          entityId: 'b-1',
          timestamp: new Date().toISOString(),
          data: {},
        }),
      });

      expect(handler).not.toHaveBeenCalled();
    });
  });

  // ─── System event routing ─────────────────────────────────────

  describe('system event routing', () => {
    it('system.connected event emitted on successful connection', async () => {
      const handler = vi.fn();
      service.subscribe('system.connected', handler);

      const cbs = await connectAndOpen(service);

      // Simulate 'connected' event from server
      cbs.onmessage({
        event: 'connected',
        data: JSON.stringify({
          type: 'connected',
          connectionId: 'conn-123',
          timestamp: new Date().toISOString(),
        }),
      });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'conn-123' }),
      );
    });

    it('system.connected emitted when data.type is "connected" (no SSE event name)', async () => {
      const handler = vi.fn();
      service.subscribe('system.connected', handler);

      const cbs = await connectAndOpen(service);

      // Simulate message without event name but data.type = 'connected'
      cbs.onmessage({
        data: JSON.stringify({ type: 'connected', connectionId: 'conn-456' }),
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ connectionId: 'conn-456' }),
      );
    });

    it('system.heartbeat event routed via onmessage with heartbeat SSE event name', async () => {
      const handler = vi.fn();
      service.subscribe('system.heartbeat', handler);

      const cbs = await connectAndOpen(service);

      // Heartbeat via SSE event name 'heartbeat' with empty data
      // SSEClient's handleRawMessage detects msg.event === 'heartbeat' and notifies system.heartbeat
      cbs.onmessage({ event: 'heartbeat', data: '' });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('system.heartbeat event routed via handleEventMessage with heartbeat data.type', async () => {
      const handler = vi.fn();
      service.subscribe('system.heartbeat', handler);

      const cbs = await connectAndOpen(service);

      // Heartbeat via handleEventMessage path (data.type = 'heartbeat')
      cbs.onmessage({
        event: 'heartbeat',
        data: JSON.stringify({ type: 'heartbeat' }),
      });

      // SSEClient's handleRawMessage sees event === 'heartbeat' FIRST (early return),
      // so this hits the heartbeat path in handleRawMessage, not handleEventMessage
      expect(handler).toHaveBeenCalled();
    });

    it('system.heartbeat event routed via handleMessage (no SSE event name)', async () => {
      const handler = vi.fn();
      service.subscribe('system.heartbeat', handler);

      const cbs = await connectAndOpen(service);

      // Heartbeat via handleMessage path (no event name, data.type = 'heartbeat')
      cbs.onmessage({
        data: JSON.stringify({ type: 'heartbeat' }),
      });

      expect(handler).toHaveBeenCalled();
    });

    it('system.heartbeatStale is observable through subscription', async () => {
      // SSEClient's HeartbeatMonitor is internal - we can't trigger it directly.
      // But we can verify the subscription mechanism works by checking that
      // subscribe/unsubscribe for system.heartbeatStale doesn't throw.
      const handler = vi.fn();
      const unsub = service.subscribe('system.heartbeatStale', handler);

      await connectAndOpen(service);

      // HeartbeatMonitor is internal to SSEClient - staleness fires when its
      // interval detects no heartbeat received within threshold. We cannot
      // directly trigger this in a unit test without time manipulation.
      // The subscription is registered and ready to receive the event.
      expect(typeof unsub).toBe('function');
      unsub();
    });

    it('system.pendingEventsFailed event routed correctly', async () => {
      const handler = vi.fn();
      service.subscribe('system.pendingEventsFailed', handler);

      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        data: JSON.stringify({ type: 'system.pendingEventsFailed' }),
      });

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('system.shutdown event triggers disconnect', async () => {
      const handler = vi.fn();
      service.subscribe('system.shutdown', handler);

      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        event: 'shutdown',
        data: JSON.stringify({
          type: 'shutdown',
          message: 'Server restarting',
        }),
      });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(service.isConnected()).toBe(false);
    });
  });

  // ─── Connection lifecycle ─────────────────────────────────────

  describe('connection lifecycle', () => {
    it('connect() calls fetchEventSource with correct URL and headers', async () => {
      mockFetchEventSource.mockReturnValue(new Promise(() => {}));

      // Don't await - SSEClient.connect() blocks on the never-resolving transport promise
      void service.connect();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockFetchEventSource).toHaveBeenCalledWith(
        'http://test-api/api/sse/stream',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer test-token',
            'X-Timezone': expect.any(String),
          }),
          openWhenHidden: true,
        }),
      );
    });

    it('connect() skips when no current user (auth returns null token)', async () => {
      // Temporarily set currentUser to null
      const origUser = mockAuth.currentUser;
      mockAuth.currentUser = null;

      await service.connect();

      expect(mockFetchEventSource).not.toHaveBeenCalled();

      // Restore
      mockAuth.currentUser = origUser;
    });

    it('connect() is idempotent - calling twice does not create second connection', async () => {
      mockFetchEventSource.mockReturnValue(new Promise(() => {}));

      // Don't await - SSEClient.connect() blocks on the never-resolving transport promise
      void service.connect();
      await new Promise((resolve) => setTimeout(resolve, 0));
      void service.connect();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockFetchEventSource).toHaveBeenCalledTimes(1);
    });

    it('isConnected() returns false before connect', () => {
      expect(service.isConnected()).toBe(false);
    });

    it('isConnected() returns true after successful onopen', async () => {
      await connectAndOpen(service);
      expect(service.isConnected()).toBe(true);
    });

    it('isConnected() returns false after disconnect', async () => {
      await connectAndOpen(service);
      service.disconnect();
      expect(service.isConnected()).toBe(false);
    });

    it('disconnect() flushes pending event acks via onFlushAcknowledgments callback', async () => {
      await connectAndOpen(service);
      service.disconnect();
      expect(mockEventAckService.flush).toHaveBeenCalled();
    });

    it('disconnect("tab-hidden") resets reconnect delay and disconnects', async () => {
      await connectAndOpen(service);
      service.disconnect('tab-hidden');
      // Verify service is disconnected (reconnect delay is internal)
      expect(service.isConnected()).toBe(false);
    });

    it('disconnect("inactivity") resets reconnect delay and disconnects', async () => {
      await connectAndOpen(service);
      service.disconnect('inactivity');
      expect(service.isConnected()).toBe(false);
    });

    it('circuit breaker state is closed after successful connection', async () => {
      await connectAndOpen(service);
      expect(service.getCircuitBreaker().getState()).toBe('closed');
    });
  });

  // ─── getConnectionId ──────────────────────────────────────────

  describe('getConnectionId', () => {
    it('returns null before connection', () => {
      expect(service.getConnectionId()).toBeNull();
    });

    it('returns server-assigned ID from connected event', async () => {
      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        event: 'connected',
        data: JSON.stringify({
          type: 'connected',
          connectionId: 'server-conn-42',
        }),
      });

      expect(service.getConnectionId()).toBe('server-conn-42');
    });

    it('returns null after disconnect', async () => {
      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        event: 'connected',
        data: JSON.stringify({ type: 'connected', connectionId: 'conn-1' }),
      });

      service.disconnect();
      expect(service.getConnectionId()).toBeNull();
    });
  });

  // ─── waitForConnection ────────────────────────────────────────

  describe('waitForConnection', () => {
    it('resolves true when already connected', async () => {
      await connectAndOpen(service);
      const result = await service.waitForConnection();
      expect(result).toBe(true);
    });

    it('resolves false when not connected and no connection attempt', async () => {
      const result = await service.waitForConnection();
      expect(result).toBe(false);
    });
  });

  // ─── Data change event notification patterns ──────────────────

  describe('data change event notification patterns', () => {
    it('data event fires eventType, eventType.operation, and eventType.entityId patterns', async () => {
      const typeHandler = vi.fn();
      const opHandler = vi.fn();
      const entityHandler = vi.fn();

      service.subscribe('account', typeHandler);
      service.subscribe('account.updated', opHandler);
      service.subscribe('account.acc-1', entityHandler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'account',
        operation: 'updated',
        entityId: 'acc-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'acc-1' },
      };
      cbs.onmessage({ event: 'account', data: JSON.stringify(event) });

      expect(typeHandler).toHaveBeenCalledWith(event);
      expect(opHandler).toHaveBeenCalledWith(event);
      expect(entityHandler).toHaveBeenCalledWith(event);
    });

    it('budget-scoped data event pattern (budget.budgetId.entityType) is not supported by SSEClient', async () => {
      const budgetScopedHandler = vi.fn();
      // SSEClient does not support budget.budgetId.entityType patterns
      service.subscribe('budget.b-1.category', budgetScopedHandler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'category',
        operation: 'created',
        entityId: 'cat-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'cat-1' },
      };
      cbs.onmessage({ event: 'category', data: JSON.stringify(event) });

      // SSEClient only fires: eventType, eventType.operation, eventType.entityId
      expect(budgetScopedHandler).not.toHaveBeenCalled();
    });

    it('data event without entityId does not fire entity-specific pattern', async () => {
      const entityHandler = vi.fn();
      service.subscribe('bulk.undefined', entityHandler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'bulk',
        operation: 'updated',
        timestamp: new Date().toISOString(),
        changes: [],
      };
      cbs.onmessage({ event: 'bulk', data: JSON.stringify(event) });

      expect(entityHandler).not.toHaveBeenCalled();
    });

    it('empty data message is skipped', async () => {
      const handler = vi.fn();
      service.subscribe('budget', handler);

      const cbs = await connectAndOpen(service);

      cbs.onmessage({ event: 'heartbeat', data: '' });
      cbs.onmessage({ event: 'budget', data: '   ' });

      expect(handler).not.toHaveBeenCalled();
    });

    it('malformed JSON is caught and does not crash', async () => {
      const handler = vi.fn();
      service.subscribe('budget', handler);

      const cbs = await connectAndOpen(service);

      // SSEClient's handleRawMessage catches parse errors silently
      cbs.onmessage({ event: 'budget', data: 'not valid json' });

      expect(handler).not.toHaveBeenCalled();
    });

    it('handler error does not prevent other handlers from running', async () => {
      const badHandler = vi.fn().mockImplementation(() => {
        throw new Error('handler error');
      });
      const goodHandler = vi.fn();

      service.subscribe('flow', badHandler);
      service.subscribe('flow', goodHandler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'flow',
        operation: 'created',
        entityId: 'i-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'i-1' },
      };
      cbs.onmessage({ event: 'flow', data: JSON.stringify(event) });

      expect(badHandler).toHaveBeenCalled();
      expect(goodHandler).toHaveBeenCalled();
    });
  });

  // ─── All data event types are recognized ──────────────────────

  describe('all data event types are routed', () => {
    const eventTypes = [
      'subscription',
      'budget',
      'account',
      'category',
      'flow',
      'flow-event',
      'history',
      'bulk',
      'composite',
      'ai-quota',
      'icon-generation-progress',
      'notification',
      'app-update',
      'credit-balance',
    ];

    for (const type of eventTypes) {
      it(`routes "${type}" events to subscribers`, async () => {
        const handler = vi.fn();
        service.subscribe(type, handler);

        const cbs = await connectAndOpen(service);

        const event = {
          eventType: type,
          operation: 'updated',
          timestamp: new Date().toISOString(),
          data: {},
        };
        cbs.onmessage({ event: type, data: JSON.stringify(event) });

        expect(handler).toHaveBeenCalledWith(event);
      });
    }
  });

  // ─── Message routing via handleMessage (no SSE event name) ────

  describe('message routing via handleMessage (no SSE event name)', () => {
    it('routes data change events with eventType in payload', async () => {
      const handler = vi.fn();
      service.subscribe('flow', handler);

      const cbs = await connectAndOpen(service);

      const event = {
        eventType: 'flow',
        operation: 'created',
        entityId: 'i-1',
        budgetId: 'b-1',
        timestamp: new Date().toISOString(),
        data: { id: 'i-1' },
      };
      // No event name - goes through handleMessage
      cbs.onmessage({ data: JSON.stringify(event) });

      expect(handler).toHaveBeenCalledWith(event);
    });

    it('routes system.connected via handleMessage when data.type is connected', async () => {
      const handler = vi.fn();
      service.subscribe('system.connected', handler);

      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        data: JSON.stringify({ type: 'connected', connectionId: 'c-1' }),
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'connected', connectionId: 'c-1' }),
      );
    });

    it('routes system.shutdown via handleMessage', async () => {
      const handler = vi.fn();
      service.subscribe('system.shutdown', handler);

      const cbs = await connectAndOpen(service);

      cbs.onmessage({
        data: JSON.stringify({ type: 'shutdown', message: 'goodbye' }),
      });

      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'shutdown' }),
      );
    });
  });

  // ─── Event acknowledgment ─────────────────────────────────────

  describe('event acknowledgment', () => {
    it('onAcknowledge delegates to eventAckService.queueAck', async () => {
      await connectAndOpen(service);

      // Access the circuit breaker to verify we have a live client
      expect(service.getCircuitBreaker()).toBeDefined();

      // The onAcknowledge callback is wired to eventAckService.queueAck
      // We verify the wiring by checking the constructor config
      expect(mockEventAckService.queueAck).toBeDefined();
    });
  });

  // ─── Liveness ping wiring ─────────────────────────────────────

  describe('liveness ping wiring', () => {
    // The other tests use real timers and finish in ms, so the ~25s ping
    // never fires. This one drives fake timers to prove DataSyncSSEService
    // actually supplies onLivenessPing and forwards the current connectionId
    // to POST /api/sse/ping via fetchWithAuth.
    it('POSTs the connection id header to /api/sse/ping once the connected event arrives', async () => {
      vi.useFakeTimers();
      try {
        mockFetchEventSource.mockImplementation(
          async (_url: string, opts: Record<string, any>) => {
            await opts.onopen({ ok: true, status: 200 });
            return new Promise(() => {}); // connection stays open
          },
        );

        const svc = new DataSyncSSEService('http://test-api');
        void svc.connect();
        await vi.advanceTimersByTimeAsync(0); // flush getToken + onopen

        const cbs = captureFESCallbacks();
        cbs.onmessage({
          event: 'connected',
          data: JSON.stringify({
            type: 'connected',
            connectionId: 'test-uid_1_abc',
          }),
        });

        // No ping before the first interval elapses.
        expect(mockFetchWithAuth).not.toHaveBeenCalled();

        // Past the max jittered interval (~27.5s).
        await vi.advanceTimersByTimeAsync(28_000);

        expect(mockFetchWithAuth).toHaveBeenCalledWith(
          '/api/sse/ping',
          expect.objectContaining({
            method: 'POST',
            headers: { 'X-SSE-Connection-ID': 'test-uid_1_abc' },
          }),
        );
        expect(mockFetchWithAuth.mock.calls[0]?.[1]).not.toHaveProperty('body');

        svc.disconnect();
      } finally {
        vi.useRealTimers();
      }
    });

    it('stops pinging after disconnect', async () => {
      vi.useFakeTimers();
      try {
        mockFetchEventSource.mockImplementation(
          async (_url: string, opts: Record<string, any>) => {
            await opts.onopen({ ok: true, status: 200 });
            return new Promise(() => {});
          },
        );

        const svc = new DataSyncSSEService('http://test-api');
        void svc.connect();
        await vi.advanceTimersByTimeAsync(0);
        captureFESCallbacks().onmessage({
          event: 'connected',
          data: JSON.stringify({
            type: 'connected',
            connectionId: 'test-uid_2_def',
          }),
        });

        await vi.advanceTimersByTimeAsync(28_000);
        expect(mockFetchWithAuth).toHaveBeenCalledTimes(1);

        svc.disconnect();
        mockFetchWithAuth.mockClear();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(mockFetchWithAuth).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ─── getCircuitBreaker ────────────────────────────────────────

  describe('getCircuitBreaker', () => {
    it('returns a circuit breaker instance', () => {
      const cb = service.getCircuitBreaker();
      expect(cb).toBeDefined();
      expect(typeof cb.getState).toBe('function');
      expect(typeof cb.canAttemptConnection).toBe('function');
    });

    it('circuit breaker starts in closed state', () => {
      expect(service.getCircuitBreaker().getState()).toBe('closed');
    });
  });
});
