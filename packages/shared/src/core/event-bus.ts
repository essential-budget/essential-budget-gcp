type EventHandler<T = any> = (payload: T) => void | Promise<void>;

export interface EventBusEvent<T = any> {
  type: string;
  payload: T;
  timestamp: string;
  source?: string;
}

export class EventBus {
  private static instance: EventBus;
  private handlers: Map<string, Set<EventHandler>> = new Map();

  private constructor() {}

  static getInstance(): EventBus {
    if (!EventBus.instance) {
      EventBus.instance = new EventBus();
    }
    return EventBus.instance;
  }

  on<T = any>(eventType: string, handler: EventHandler<T>): () => void {
    if (!this.handlers.has(eventType)) {
      this.handlers.set(eventType, new Set());
    }

    const eventHandlers = this.handlers.get(eventType)!;
    eventHandlers.add(handler);

    // Return unsubscribe function
    return () => {
      eventHandlers.delete(handler);
      if (eventHandlers.size === 0) {
        this.handlers.delete(eventType);
      }
    };
  }

  async emit<T = any>(
    eventType: string,
    payload: T,
    source?: string,
  ): Promise<void> {
    const event: EventBusEvent<T> = {
      type: eventType,
      payload,
      timestamp: new Date().toISOString(),
      source,
    };

    const handlers = this.handlers.get(eventType);
    if (!handlers) return;

    const promises: Promise<void>[] = [];

    for (const handler of handlers) {
      const result = handler(event.payload);
      if (result instanceof Promise) {
        promises.push(result);
      }
    }

    await Promise.all(promises);
  }

  once<T = any>(eventType: string, handler: EventHandler<T>): void {
    const wrappedHandler: EventHandler<T> = (payload: T) => {
      handler(payload);
      this.off(eventType, wrappedHandler);
    };

    this.on(eventType, wrappedHandler);
  }

  off(eventType: string, handler?: EventHandler): void {
    if (!handler) {
      this.handlers.delete(eventType);
      return;
    }

    const eventHandlers = this.handlers.get(eventType);
    if (eventHandlers) {
      eventHandlers.delete(handler);
      if (eventHandlers.size === 0) {
        this.handlers.delete(eventType);
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}

// Export singleton instance
export const eventBus = EventBus.getInstance();

// Common event types
export const RECEIPT_EVENTS = {
  CREATED: 'receipt.created',
  UPDATED: 'receipt.updated',
  DELETED: 'receipt.deleted',
  PROCESSED: 'receipt.processed',
  FAILED: 'receipt.failed',
} as const;

export const AI_EVENTS = {
  SESSION_STARTED: 'ai.session.started',
  SESSION_COMPLETED: 'ai.session.completed',
  SESSION_FAILED: 'ai.session.failed',
  PROMPT_GENERATED: 'ai.prompt.generated',
  RESPONSE_RECEIVED: 'ai.response.received',
} as const;
