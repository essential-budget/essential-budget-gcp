export declare const FIRESTORE_COLLECTIONS: {
    readonly USERS: "users";
    readonly RECEIPTS: "receipts";
    readonly AI_SESSIONS: "ai_sessions";
    readonly CONSENTS: "consents";
    readonly PREFERENCES: "preferences";
    readonly BUDGETS: "budgets";
    readonly TRANSACTIONS: "transactions";
};
export declare const RECEIPT_STATUS: {
    readonly PENDING: "pending";
    readonly PROCESSING: "processing";
    readonly PROCESSED: "processed";
    readonly FAILED: "failed";
    readonly MANUAL: "manual";
};
export declare const PAYMENT_METHODS: {
    readonly CASH: "cash";
    readonly CREDIT: "credit";
    readonly DEBIT: "debit";
    readonly DIGITAL: "digital";
    readonly OTHER: "other";
};
export declare const SUBSCRIPTION_TIERS: {
    readonly FREE: "free";
    readonly PREMIUM: "premium";
};
export declare const AI_PROVIDERS: {
    readonly OPENAI: "openai";
    readonly GEMINI: "gemini";
};
export declare const LIMITS: {
    readonly FREE_TIER: {
        readonly RECEIPTS_PER_MONTH: 10;
        readonly OCR_REQUESTS_PER_MONTH: 10;
        readonly AI_PROMPTS_PER_MONTH: 5;
    };
    readonly PREMIUM_TIER: {
        readonly RECEIPTS_PER_MONTH: -1;
        readonly OCR_REQUESTS_PER_MONTH: -1;
        readonly AI_PROMPTS_PER_MONTH: -1;
    };
};
export declare const ERROR_CODES: {
    readonly UNAUTHORIZED: "UNAUTHORIZED";
    readonly FORBIDDEN: "FORBIDDEN";
    readonly NOT_FOUND: "NOT_FOUND";
    readonly VALIDATION_ERROR: "VALIDATION_ERROR";
    readonly RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED";
    readonly INTERNAL_ERROR: "INTERNAL_ERROR";
    readonly OCR_FAILED: "OCR_FAILED";
    readonly RECEIPT_PROCESSING_FAILED: "RECEIPT_PROCESSING_FAILED";
};
//# sourceMappingURL=index.d.ts.map