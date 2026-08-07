/**
 * Budget Data Schemas
 *
 * Unified schema system for budget data validation.
 *
 * Two schemas are exported:
 * 1. `budgetDataSchema` (flexible) - For AI responses, accepts null for optional fields
 * 2. `strictBudgetDataSchema` (strict) - For backup/restore with cross-entity validation
 *
 * Both schemas produce the same output type after parsing.
 */

export {
  // Raw schema (for JSON Schema generation - no transforms)
  aiBudgetDataRawSchema,
  // Validation schema (with preprocess for AI quirks)
  baseBudgetDataSchema as budgetDataSchema,
  baseBudgetDataSchema as aiBudgetDataSchema, // Alias for backward compatibility
  // Backup schema (supports one-time schedules)
  baseBackupDataSchema,
  // Legacy-key normalizer: import accepts `items`-keyed files forever (L7)
  legacyItemsKeyToFlows,
  baseFullScheduleSchema,
  baseOneTimeScheduleSchema,
  // Entity schemas
  baseBudgetSchema,
  baseBackupBudgetSchema,
  baseAccountSchema,
  baseCategorySchema,
  baseFlowSchema,
  baseBackupFlowSchema,
  baseRecurringScheduleSchema,
  baseWeeklyScheduleSchema,
  baseMonthlyScheduleSchema,
  // Types - AI (recurring only)
  type BaseBudgetData,
  type BaseBudgetData as AIBudgetData, // Alias for backward compatibility
  type BaseRecurringSchedule,
  type BaseRecurringSchedule as AISchedule, // Alias
  type BaseWeeklySchedule,
  type BaseWeeklySchedule as AIWeeklySchedule, // Alias
  type BaseMonthlySchedule,
  type BaseMonthlySchedule as AIMonthlySchedule, // Alias
  type BaseAccount,
  type BaseCategory,
  type BaseFlow,
  // Types - Backup (supports one-time)
  type BaseBackupData,
  type BaseBackupBudget,
  type BaseBackupFlow,
  type BaseFullSchedule,
  type BaseOneTimeSchedule,
  // Receipt backup schemas + types (receipt plan 1 section 6)
  baseReceiptBackupSchema,
  baseReceiptLineItemBackupSchema,
  baseMerchantAliasBackupSchema,
  type BaseReceiptBackup,
  type BaseReceiptLineItemBackup,
  type BaseMerchantAliasBackup,
} from './base';

// Export normalizer for testing
export { normalizeAIResponse } from './normalize';

export {
  // Individual refinement functions (for custom validation pipelines)
  noDuplicateAccountNames,
  noDuplicateCategoryNames,
  validParentReferences,
  noSelfReferencingCategories,
  noCircularParentReferences,
  validFlowReferences,
  validTransferFlows,
  validScheduleDateRange,
  validRepeatConfiguration,
  // Composite refinement
  applyRefinements,
} from './refinements';

// =============================================================================
// Strict Schema (with refinements)
// =============================================================================

import { baseBackupDataSchema } from './base';
import { applyRefinements } from './refinements';

/**
 * Strict budget data schema with all cross-entity validations.
 * Use for backup/restore where data integrity must be verified.
 * Supports both recurring and one-time schedules.
 */
export const strictBudgetDataSchema = applyRefinements(baseBackupDataSchema);

/**
 * Backward compatibility alias
 */
export const backupDataSchema = strictBudgetDataSchema;

// =============================================================================
// Type Aliases (backward compatibility)
// =============================================================================

import type { BaseBackupData, BaseFullSchedule } from './base';

/**
 * Type for validated backup data - supports one-time schedules
 */
export type ValidatedBackupData = BaseBackupData;
export type StrictBudgetData = BaseBackupData;

/**
 * Type for backup schedules - supports both recurring and one-time
 */
export type ValidatedBackupSchedule = BaseFullSchedule;
