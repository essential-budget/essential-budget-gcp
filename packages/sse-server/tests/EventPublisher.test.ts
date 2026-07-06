import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { EventBus, SSEEvent } from '../src/types.js';
import { EventPublisher, EventQueue } from '../src/core/EventPublisher.js';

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

function createMockEventBus(): EventBus {
  return {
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
    initialize: vi.fn().mockResolvedValue(undefined),
    shutdown: vi.fn().mockResolvedValue(undefined),
    isHealthy: vi.fn().mockResolvedValue(true),
  };
}

describe('EventQueue', () => {
  let queue: EventQueue;

  beforeEach(() => {
    queue = new EventQueue();
  });

  it('starts with size 0', () => {
    expect(queue.size).toBe(0);
  });

  it('add increases size', () => {
    queue.add(createMockEvent());
    expect(queue.size).toBe(1);

    queue.add(createMockEvent());
    expect(queue.size).toBe(2);
  });

  it('getAll returns all added events', () => {
    const event1 = createMockEvent({ entityId: 'e1' });
    const event2 = createMockEvent({ entityId: 'e2' });

    queue.add(event1);
    queue.add(event2);

    const all = queue.getAll();
    expect(all).toHaveLength(2);
    expect(all[0]).toEqual(event1);
    expect(all[1]).toEqual(event2);
  });

  it('getAll returns a copy, not a reference to the internal array', () => {
    const event = createMockEvent();
    queue.add(event);

    const result1 = queue.getAll();
    const result2 = queue.getAll();

    expect(result1).not.toBe(result2);
    expect(result1).toEqual(result2);

    // Mutating the returned array should not affect the queue
    result1.push(createMockEvent());
    expect(queue.size).toBe(1);
  });

  it('clear empties the queue', () => {
    queue.add(createMockEvent());
    queue.add(createMockEvent());
    expect(queue.size).toBe(2);

    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.getAll()).toEqual([]);
  });

  it('size reflects actual count after add and clear', () => {
    expect(queue.size).toBe(0);

    queue.add(createMockEvent());
    expect(queue.size).toBe(1);

    queue.add(createMockEvent());
    queue.add(createMockEvent());
    expect(queue.size).toBe(3);

    queue.clear();
    expect(queue.size).toBe(0);

    queue.add(createMockEvent());
    expect(queue.size).toBe(1);
  });
});

describe('EventPublisher', () => {
  let mockEventBus: EventBus;

  beforeEach(() => {
    mockEventBus = createMockEventBus();
  });

  it('publish calls eventBus.publish with the correct channel and event', async () => {
    const publisher = new EventPublisher(mockEventBus);
    const event = createMockEvent();

    await publisher.publish(event);

    expect(mockEventBus.publish).toHaveBeenCalledOnce();
    expect(mockEventBus.publish).toHaveBeenCalledWith('data-changes', event);
  });

  it('publish uses default channel "data-changes"', async () => {
    const publisher = new EventPublisher(mockEventBus);
    const event = createMockEvent();

    await publisher.publish(event);

    expect(mockEventBus.publish).toHaveBeenCalledWith('data-changes', event);
  });

  it('publish uses custom channel when provided', async () => {
    const publisher = new EventPublisher(mockEventBus, 'custom-channel');
    const event = createMockEvent();

    await publisher.publish(event);

    expect(mockEventBus.publish).toHaveBeenCalledWith('custom-channel', event);
  });

  it('createQueue returns a new EventQueue instance', () => {
    const publisher = new EventPublisher(mockEventBus);
    const queue = publisher.createQueue();

    expect(queue).toBeInstanceOf(EventQueue);
    expect(queue.size).toBe(0);
  });

  it('createQueue returns distinct instances on each call', () => {
    const publisher = new EventPublisher(mockEventBus);
    const q1 = publisher.createQueue();
    const q2 = publisher.createQueue();

    expect(q1).not.toBe(q2);
  });

  it('flushQueue publishes all events in order', async () => {
    const publisher = new EventPublisher(mockEventBus);
    const queue = publisher.createQueue();

    const event1 = createMockEvent({ entityId: 'e1' });
    const event2 = createMockEvent({ entityId: 'e2' });
    const event3 = createMockEvent({ entityId: 'e3' });

    queue.add(event1);
    queue.add(event2);
    queue.add(event3);

    await publisher.flushQueue(queue);

    expect(mockEventBus.publish).toHaveBeenCalledTimes(3);

    const calls = vi.mocked(mockEventBus.publish).mock.calls;
    expect(calls[0]).toEqual(['data-changes', event1]);
    expect(calls[1]).toEqual(['data-changes', event2]);
    expect(calls[2]).toEqual(['data-changes', event3]);
  });

  it('flushQueue clears the queue after publishing', async () => {
    const publisher = new EventPublisher(mockEventBus);
    const queue = publisher.createQueue();

    queue.add(createMockEvent());
    queue.add(createMockEvent());

    expect(queue.size).toBe(2);

    await publisher.flushQueue(queue);

    expect(queue.size).toBe(0);
    expect(queue.getAll()).toEqual([]);
  });

  it('flushQueue with empty queue is a no-op', async () => {
    const publisher = new EventPublisher(mockEventBus);
    const queue = publisher.createQueue();

    await publisher.flushQueue(queue);

    expect(mockEventBus.publish).not.toHaveBeenCalled();
    expect(queue.size).toBe(0);
  });

  it('flushQueue uses the custom channel', async () => {
    const publisher = new EventPublisher(mockEventBus, 'my-channel');
    const queue = publisher.createQueue();

    queue.add(createMockEvent());
    queue.add(createMockEvent());

    await publisher.flushQueue(queue);

    const calls = vi.mocked(mockEventBus.publish).mock.calls;
    expect(calls[0][0]).toBe('my-channel');
    expect(calls[1][0]).toBe('my-channel');
  });

  it('flushQueue propagates errors from eventBus.publish', async () => {
    vi.mocked(mockEventBus.publish).mockRejectedValueOnce(
      new Error('Bus failure'),
    );

    const publisher = new EventPublisher(mockEventBus);
    const queue = publisher.createQueue();
    queue.add(createMockEvent());

    await expect(publisher.flushQueue(queue)).rejects.toThrow('Bus failure');
  });
});
