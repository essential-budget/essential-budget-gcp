export class EventBus {
    constructor() {
        this.handlers = new Map();
    }
    static getInstance() {
        if (!EventBus.instance) {
            EventBus.instance = new EventBus();
        }
        return EventBus.instance;
    }
    on(eventType, handler) {
        if (!this.handlers.has(eventType)) {
            this.handlers.set(eventType, new Set());
        }
        const eventHandlers = this.handlers.get(eventType);
        eventHandlers.add(handler);
        // Return unsubscribe function
        return () => {
            eventHandlers.delete(handler);
            if (eventHandlers.size === 0) {
                this.handlers.delete(eventType);
            }
        };
    }
    async emit(eventType, payload, source) {
        const event = {
            type: eventType,
            payload,
            timestamp: new Date().toISOString(),
            source,
        };
        const handlers = this.handlers.get(eventType);
        if (!handlers)
            return;
        const promises = [];
        for (const handler of handlers) {
            const result = handler(event.payload);
            if (result instanceof Promise) {
                promises.push(result);
            }
        }
        await Promise.all(promises);
    }
    once(eventType, handler) {
        const wrappedHandler = (payload) => {
            handler(payload);
            this.off(eventType, wrappedHandler);
        };
        this.on(eventType, wrappedHandler);
    }
    off(eventType, handler) {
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
    clear() {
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
};
export const AI_EVENTS = {
    SESSION_STARTED: 'ai.session.started',
    SESSION_COMPLETED: 'ai.session.completed',
    SESSION_FAILED: 'ai.session.failed',
    PROMPT_GENERATED: 'ai.prompt.generated',
    RESPONSE_RECEIVED: 'ai.response.received',
};
