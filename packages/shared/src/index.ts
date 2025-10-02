// Types (export first for priority)
export * from './types';
export * from './types/budget-tracker';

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
  ItemResolutionSchema,
  type ItemResolution,
  BulkMatchResolutionSchema,
  type BulkMatchResolution,
} from './schemas/budget-tracker/transaction-matching.schema';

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

// Services
export * from './services/PromptGenerationService';
