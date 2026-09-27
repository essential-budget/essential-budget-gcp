export const RECEIPT_STATUS = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  FAILED: 'failed',
  MANUAL: 'manual',
} as const;

export const PAYMENT_METHODS = {
  CASH: 'cash',
  CREDIT: 'credit',
  DEBIT: 'debit',
  DIGITAL: 'digital',
  OTHER: 'other',
} as const;

export const SUBSCRIPTION_TIERS = {
  FREE: 'free',
  PREMIUM: 'premium',
} as const;

/**
 * Default name for a receipts-first budget container (receipt plan 2026-08-06,
 * D1). Every receipt-first entry point (the Welcome modal's capture-receipts
 * fork, the Create Budget dialog's "From Receipts" source) prefills this name
 * when the user does not type one.
 */
export const DEFAULT_RECEIPTS_FIRST_BUDGET_NAME = 'My Budget';

export const AI_PROVIDERS = {
  OPENAI: 'openai',
  GEMINI: 'gemini',
} as const;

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
} as const;

export const ERROR_CODES = {
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RATE_LIMIT_EXCEEDED: 'RATE_LIMIT_EXCEEDED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  OCR_FAILED: 'OCR_FAILED',
  RECEIPT_PROCESSING_FAILED: 'RECEIPT_PROCESSING_FAILED',
} as const;

// Canonical product taxonomy (single source of truth for product_canonical;
// shared by receipts, shopping lists, recipes, and import)
export {
  PRODUCT_TAXONOMY,
  PRODUCT_TAXONOMY_VERSION,
  normalizeCanonicalProduct,
} from './product-taxonomy';

// Department rollup for the taxonomy (receipt Spending report)
export {
  RECEIPT_DEPARTMENTS,
  type ReceiptDepartment,
  departmentOf,
  departmentLabel,
  receiptDepartmentMembership,
} from './product-departments';

// Export premium features
export {
  PREMIUM_FEATURES,
  FEATURE_IDS,
  BUDGET_SHARING_LIMITS,
  RESOURCE_LIMITS,
  type FeatureId,
  type PremiumFeature,
  getPremiumFeatureById,
} from './premium-features';

// Export budgeting icons
export * from './BudgetingIcons';

// Export budgeting icon descriptions
export * from './BudgetingIconDescriptions';

// Export database enum mappings
export * from './db-enums';

// Canonical schedule frequency vocabulary + normalizer
export * from './frequency';

// Notification alert channel matrix (toast/push defaults per type)
export * from './notification-channels';

// Free-tier receipt scan allowance (one dial for enforcement + plan captions)
export * from './receipt-quota';

// AI credits: the only user-facing unit for the monthly AI allowance (D7)
export * from './ai-credits';

// Plaid connected-account cap (billable unit is an account, not a bank)
export * from './plaid-limits';

// Canonical category/subcategory tree (E3): seed chart + AI example
export * from './canonical-categories';

// What deleting a budget removes and keeps (R002): the dialog's only source
export * from './budget-deletion';
