type EventHandler<T = any> = (payload: T) => void | Promise<void>;
export interface EventBusEvent<T = any> {
    type: string;
    payload: T;
    timestamp: string;
    source?: string;
}
export declare class EventBus {
    private static instance;
    private handlers;
    private constructor();
    static getInstance(): EventBus;
    on<T = any>(eventType: string, handler: EventHandler<T>): () => void;
    emit<T = any>(eventType: string, payload: T, source?: string): Promise<void>;
    once<T = any>(eventType: string, handler: EventHandler<T>): void;
    off(eventType: string, handler?: EventHandler): void;
    clear(): void;
}
export declare const eventBus: EventBus;
export declare const RECEIPT_EVENTS: {
    readonly CREATED: "receipt.created";
    readonly UPDATED: "receipt.updated";
    readonly DELETED: "receipt.deleted";
    readonly PROCESSED: "receipt.processed";
    readonly FAILED: "receipt.failed";
};
export declare const AI_EVENTS: {
    readonly SESSION_STARTED: "ai.session.started";
    readonly SESSION_COMPLETED: "ai.session.completed";
    readonly SESSION_FAILED: "ai.session.failed";
    readonly PROMPT_GENERATED: "ai.prompt.generated";
    readonly RESPONSE_RECEIVED: "ai.response.received";
};
export {};
//# sourceMappingURL=event-bus.d.ts.map