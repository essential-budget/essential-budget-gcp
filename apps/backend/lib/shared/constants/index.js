export const FIRESTORE_COLLECTIONS = {
    USERS: 'users',
    RECEIPTS: 'receipts',
    AI_SESSIONS: 'ai_sessions',
    CONSENTS: 'consents',
    PREFERENCES: 'preferences',
    BUDGETS: 'budgets',
    TRANSACTIONS: 'transactions',
};
export const RECEIPT_STATUS = {
    PENDING: 'pending',
    PROCESSING: 'processing',
    PROCESSED: 'processed',
    FAILED: 'failed',
    MANUAL: 'manual',
};
export const PAYMENT_METHODS = {
    CASH: 'cash',
    CREDIT: 'credit',
    DEBIT: 'debit',
    DIGITAL: 'digital',
    OTHER: 'other',
};
export const SUBSCRIPTION_TIERS = {
    FREE: 'free',
    PREMIUM: 'premium',
};
export const AI_PROVIDERS = {
    OPENAI: 'openai',
    GEMINI: 'gemini',
};
export const LIMITS = {
    FREE_TIER: {
        RECEIPTS_PER_MONTH: 10,
        OCR_REQUESTS_PER_MONTH: 10,
        AI_PROMPTS_PER_MONTH: 5,
    },
    PREMIUM_TIER: {
        RECEIPTS_PER_MONTH: -1, // unlimited
        OCR_REQUESTS_PER_MONTH: -1, // unlimited
        AI_PROMPTS_PER_MONTH: -1, // unlimited
    },
};
export const ERROR_CODES = {
    UNAUTHORIZED: 'UNAUTHORIZED',
    FORBIDDEN: 'FORBIDDEN',
    NOT_FOUND: 'NOT_FOUND',
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
    INTERNAL_ERROR: 'INTERNAL_ERROR',
    OCR_FAILED: 'OCR_FAILED',
    RECEIPT_PROCESSING_FAILED: 'RECEIPT_PROCESSING_FAILED',
};
