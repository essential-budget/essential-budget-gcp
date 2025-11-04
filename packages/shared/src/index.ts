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
  AddTransactionHashSchema,
  type UpdateItem,
} from './schemas/budget-tracker/item.schema';

export {
  backupDataSchema,
  type ValidatedBackupData,
  type ValidatedBackupBudget,
  type ValidatedBackupAccount,
  type ValidatedBackupCategory,
  type ValidatedBackupItem,
  type ValidatedBackupSchedule,
  validateBackupData,
  safeParseBackupData,
  sanitizeMonthlyScheduleDates,
  correctScheduleStartDate,
  correctBackupDataDates,
} from './schemas/backup/backup.schema';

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
  StructuredInsightsSchema,
  type StructuredInsights,
  InsightItemSchema,
  type InsightItem,
  LegacyInsightsSchema,
  type LegacyInsights,
} from './schemas/budget-tracker/insights.schemas';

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

// Services
export * from './services/PromptGenerationService';
