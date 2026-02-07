/**
 * EventPublisher - Publishes events to the event bus with queuing support.
 *
 * Provides transaction-friendly event queuing: queue events during a transaction,
 * flush them after commit.
 */

import type { SSEEvent, EventBus } from '../types.js';

export class EventQueue {
  private events: SSEEvent[] = [];

  add(event: SSEEvent): void {
    this.events.push(event);
  }

  getAll(): SSEEvent[] {
    return [...this.events];
  }

  clear(): void {
    this.events = [];
  }

  get size(): number {
    return this.events.length;
  }
}

export class EventPublisher {
  constructor(
    private readonly eventBus: EventBus,
    private readonly channel: string = 'data-changes',
  ) {}

  /** Publish a single event immediately. */
  async publish(event: SSEEvent): Promise<void> {
    await this.eventBus.publish(this.channel, event);
  }

  /** Create a queue for batching events (e.g., within a transaction). */
  createQueue(): EventQueue {
    return new EventQueue();
  }

  /** Flush all queued events to the event bus. Call after transaction commit. */
  async flushQueue(queue: EventQueue): Promise<void> {
    const events = queue.getAll();
    queue.clear();

    for (const event of events) {
      await this.eventBus.publish(this.channel, event);
    }
  }
}
