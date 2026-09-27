// Types (export first for priority)
export * from './types';
export * from './types/budget-tracker';
export * from './types/permissions';

// Don't re-export all schemas to avoid conflicts - import them directly when needed
// Users should import from '@my-eb-app/shared/schemas' for schema types

// Export specific schemas needed by backend and mobile
export {
  CreateFlowSchema,
  UpdateFlowSchema,
  MarkPositionSchema,
  type UpdateFlow,
} from './schemas/budget-tracker/flow.schema';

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
  baseFlowSchema,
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
  type AIFlowEventMatch,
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
  BudgetAnalysisResponseSchema,
  BudgetAnalysisAIResponseSchema,
  AnalysisFirstOccurrenceSchema,
  MAX_FIRST_OCCURRENCES,
  FIRST_OCCURRENCE_WINDOW_DAYS,
  type BudgetAnalysisResponse,
  type AnalysisNewFlow,
  type AnalysisUpdate,
  type AnalysisRemoval,
  type AnalysisFrequency,
  type AnalysisFirstOccurrence,
} from './schemas/budget-analysis.schema';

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
  PublicBudgetDetailsSchema,
  type PublicBudgetDetails,
} from './schemas/budget-tracker/budget-sharing.schema';

// Budget access type constants
export {
  ACCESS_TYPE,
  type AccessType,
} from './schemas/budget-tracker/budget.schema';

// Constants
export * from './constants';
export * from './utils/receiptTaxAllocation';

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
export * from './utils/receiptUnits';
export * from './utils/receiptProductCode';
export * from './utils/receiptPrintedLine';
export * from './utils/receiptLineAbbreviation';
export * from './utils/basket';
export * from './utils/ScheduleFormatUtils';
export * from './utils/FlowEventCalculator';
export * from './utils/JsonUtils';
export * from './utils/theme-css.utils';
export * from './utils/svg-sanitizer';
export * from './utils/font-name.utils';
export * from './utils/ColorContrastUtils';
export * from './utils/ColorValidationUtils';
export * from './utils/palette-color.utils';
export * from './utils/ScheduleChangeAnalyzer';
export * from './utils/scheduleOccurrences';
export * from './utils/ValidationUtils';
export * from './utils/compareBudgetSummary';

// Theme backup (re-export from theme.schema.ts)
export {
  ThemeBackupSchema,
  type ThemeBackup,
  validateThemeBackup,
} from './schemas/budget-tracker/theme.schema';

// Icon set download manifest types (re-export from icon-set.schema.ts)
export {
  IconSetBackupIconSchema,
  IconSetBackupManifestSchema,
  type IconSetBackupIcon,
  type IconSetBackupManifest,
} from './schemas/budget-tracker/icon-set.schema';

// Services
export * from './services/PromptGenerationService';

// Credits
export * from './schemas/credits.schema';
