// Types (export first for priority)
export * from './types';
export * from './types/budget-tracker';
export * from './types/permissions';

// Schemas (export schemas but rename conflicting types)
export * from './schemas/receipt-scanner/receipt.schema';
export * from './schemas/receipt-scanner/ocr.schema';
// Don't re-export all schemas to avoid conflicts - import them directly when needed
// Users should import from '@my-eb-app/shared/schemas' for schema types

// Export specific schemas needed by backend and mobile
export {
  CreateItemSchema,
  UpdateItemSchema,
  MarkPositionSchema,
  type UpdateItem,
} from './schemas/budget-tracker/item.schema';

// Budget data schemas (unified)
export {
  // Raw schema (for JSON Schema generation - no transforms)
  aiBudgetDataRawSchema,
  // Main schemas
  budgetDataSchema,
  aiBudgetDataSchema, // Alias for backward compatibility
  strictBudgetDataSchema,
  backupDataSchema, // Alias for strictBudgetDataSchema
  // Entity schemas
  baseBudgetSchema,
  baseAccountSchema,
  baseCategorySchema,
  baseItemSchema,
  baseRecurringScheduleSchema,
  baseFullScheduleSchema,
  // Refinement functions
  applyRefinements,
  // Normalizer (for testing)
  normalizeAIResponse,
  // Types
  type BaseBudgetData,
  type AIBudgetData, // Alias
  type ValidatedBackupData, // Alias
  type BaseRecurringSchedule,
  type BaseFullSchedule,
  type AISchedule, // Alias
  type AIWeeklySchedule,
  type AIMonthlySchedule,
  type ValidatedBackupSchedule, // Alias
} from './schemas/budget-data';

// Backup utility functions (re-export from backup.schema.ts)
export {
  type ValidatedBackupBudget,
  type ValidatedBackupAccount,
  type ValidatedBackupCategory,
  type ValidatedBackupItem,
  validateBackupData,
  safeParseBackupData,
  sanitizeMonthlyScheduleDates,
  correctScheduleStartDate,
  correctBackupDataDates,
} from './schemas/backup/backup.schema';

export {
  aiTransactionMatchingResponseSchema,
  aiTransactionMatchingRawSchema,
  type AITransactionMatchingResponse,
  type AITransactionMatch,
  type AIItemEventMatch,
  type AIAccountEvents,
} from './schemas/ai-transaction-matching.schema';

export {
  BulkTransactionDataSchema,
  BulkResolutionMatchSchema,
  BulkResolveTransactionsSchema,
  BulkResolveResponseSchema,
  type BulkTransactionData,
  type BulkResolutionMatch,
  type BulkResolveTransactionsRequest,
  type BulkResolveResponse,
} from './schemas/budget-tracker/transaction-matching.schema';

export {
  PermissionLevelSchema,
  type PermissionLevel,
  ShareBudgetRequestSchema,
  type ShareBudgetRequest,
  UpdateSharePermissionRequestSchema,
  type UpdateSharePermissionRequest,
  BudgetShareResponseSchema,
  type BudgetShareResponse,
  ShareBudgetSuccessResponseSchema,
  type ShareBudgetSuccessResponse,
  UpdateSharePermissionResponseSchema,
  type UpdateSharePermissionResponse,
  RevokeShareResponseSchema,
  type RevokeShareResponse,
  GetBudgetSharesResponseSchema,
  type GetBudgetSharesResponse,
  ShareErrorResponseSchema,
  type ShareErrorResponse,
} from './schemas/budget-tracker/budget-sharing.schema';

export {
  CustomIconBaseSchema,
  CustomIconSchema,
  CreateCustomIconSchema,
  UpdateCustomIconSchema,
  AIIconGenerateRequestSchema,
  AIIconGenerateResponseSchema,
  CustomIconBackupSchema,
  type CustomIconBase,
  type CustomIcon,
  type CreateCustomIcon,
  type UpdateCustomIcon,
  type AIIconGenerateRequest,
  type AIIconGenerateResponse,
  type CustomIconBackup,
  isCustomIconReference,
  extractCustomIconKey,
  createCustomIconReference,
  generateIconKey,
  CUSTOM_ICON_LIMITS,
} from './schemas/budget-tracker/custom-icon.schema';

// Constants
export * from './constants';

// Core
export * from './core/event-bus';
export * from './core/error-handler';

// Utils
export * from './utils/geminiCostCalculator';
export * from './utils/EntityHasher';
export * from './utils/TransactionHasher';
export * from './utils/IntelligentTransactionParser';
export * from './utils/DateUtils';
export * from './utils/NumberUtils';
export * from './utils/ScheduleFormatUtils';
export * from './utils/ItemEventCalculator';
export * from './utils/JsonUtils';

// Services
export * from './services/PromptGenerationService';
