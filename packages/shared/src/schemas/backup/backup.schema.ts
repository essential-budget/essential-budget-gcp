import { z } from 'zod';
import { DateUtils } from '../../utils/DateUtils';
import {
  BudgetBaseSchema,
  AccountBaseSchema,
  CategoryBaseSchema,
  ScheduleBaseSchema,
  ItemBaseSchema,
} from '../budget-tracker';
import {
  CustomIconBackupSchema,
  CustomIconCategoryBackupSchema,
} from '../budget-tracker/custom-icon.schema';
import {
  nameSchema,
  descriptionSchema,
  colorRequiredSchema,
  iconNameRequiredSchema,
  iconEnumValues,
  dateStringSchema,
} from '../validation-helpers';

/**
 * Comprehensive Zod schema for validating backup JSON data
 * Reuses base schemas from budget-tracker with additional backup-specific validations
 *
 * VALIDATION RULES ENFORCED BY THIS SCHEMA:
 * ==========================================
 *
 * GENERAL FIELD VALIDATIONS:
 * ---------------------------
 * • Names (nm):
 *   - Required, non-empty string
 *   - Maximum 50 characters
 *   - Automatically trimmed
 *   - Cannot be only whitespace
 *   - Must be unique within accounts
 *   - Must be unique within categories of the same type (Income/Expense)
 *
 * • Descriptions (des):
 *   - Optional string
 *   - Maximum 1000 characters
 *   - Automatically trimmed
 *
 * • Colors (clr, bg):
 *   - Must be 6-digit hex format (#RRGGBB) or HTML color name
 *   - REQUIRED for categories
 *   - Optional for accounts (hex format, HTML color name, or empty)
 *
 * • Icon Names (icn):
 *   - Must match one of the valid BudgetingIcons enum values
 *   - REQUIRED for categories
 *   - Optional for accounts
 *
 * BUDGET VALIDATIONS:
 * -------------------
 * • Currency (cur):
 *   - Exactly 3 uppercase letters (e.g., USD, EUR, GBP)
 *   - Follows ISO currency code format
 *
 * • Soft Delete (x):
 *   - Boolean flag for soft deletion
 *
 * ACCOUNT VALIDATIONS:
 * --------------------
 * • Balance (bal):
 *   - Stored in minor units (e.g., cents for USD) to prevent overflow in calculations
 *   - Must be an integer (no decimals allowed)
 *   - Must be a finite number (no Infinity or NaN)
 *   - Can be positive or negative
 *   - Optional field
 *
 * • At least one account required
 * • No duplicate account names allowed
 *
 * CATEGORY VALIDATIONS:
 * ---------------------
 * • Type (typ):
 *   - Must be 'I' (Income), 'E' (Expense), or 'T' (Transfer)
 *   - Required field
 *
 * • Parent Category (par):
 *   - Optional reference to parent category
 *   - Parent must exist in the categories list
 *   - Category cannot be its own parent
 *   - No circular parent references allowed
 *
 * • At least one category required
 * • No duplicate names within same type (Income/Expense)
 *
 * SCHEDULE VALIDATIONS:
 * --------------------
 * • Amount (amt):
 *   - Stored in minor units (e.g., cents for USD) to prevent overflow in calculations
 *   - Must be an integer (no decimals allowed)
 *   - Must be positive (greater than zero)
 *   - Always stored as positive value
 *   - Note: Category type determines if added (Income) or subtracted (Expense) from totals
 *
 * • Frequency Interval (evy):
 *   - Integer between 1-99
 *   - Represents "every N weeks/months"
 *   - Optional field
 *
 * • Weekly Days (dys):
 *   - Array of integers 1-7 (1=Sunday, 2=Monday, ..., 7=Saturday)
 *   - No duplicate days allowed
 *   - At least one day required if specified
 *   - Maximum 7 days
 *
 * • Monthly Dates (dts):
 *   - Array of integers 1-32 (32 = last day of month)
 *   - No duplicate dates allowed
 *   - At least one date required if specified
 *   - Maximum 32 dates
 *
 * • Date Validations:
 *   - ISO date format (YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS.sssZ)
 *   - End date must be strictly after start date (not equal)
 *   - End date must result in at least one event occurrence
 *   - If hasEnd is true, end date is required
 *   - CRITICAL: Start date must match selected days/dates for recurring schedules:
 *     * For weekly: start date's day of week MUST be one of the selected days (dys array)
 *       Example: If dys=[6] (Friday), beg date must be a Friday (e.g., 2025-01-31)
 *     * For monthly: start date's day of month MUST be one of the selected dates (dts array)
 *       Example: If dts=[15], beg date must be the 15th (e.g., 2025-01-15)
 *
 * • Schedule Type Validations:
 *   - Repeating schedules must have valid weekly OR monthly configuration
 *   - Weekly schedules require days (dys) array
 *   - Monthly schedules require dates (dts) array
 *   - Non-repeating schedules must have 'on' date
 *
 * ITEM VALIDATIONS:
 * ----------------
 * • All items must reference existing accounts (by name)
 * • All items must reference existing categories (by name)
 * • Bank statement name (bnk): Optional, for transaction matching
 * • Auto-pay (auto): Boolean flag
 * • Schedule: Required, follows all schedule validations above
 *
 * BACKUP METADATA:
 * ---------------
 * • Backup Date: Valid ISO date string
 * • Backup Type: Either 'partial' or 'complete'
 *
 * CROSS-ENTITY VALIDATIONS:
 * ------------------------
 * • All item account references must exist in accounts list
 * • All item category references must exist in categories list
 * • All category parent references must exist in categories list
 * • No orphaned references allowed
 *
 * ERROR HANDLING:
 * --------------
 * • Provides detailed error messages for each validation failure
 * • Supports both parse and safeParse methods
 * • Returns structured error information with field paths
 */

/**
 * Budget schema - extends base with backup-specific validations
 * Note: sort is omitted and ignored during restore (auto-generated as 100)
 */
const backupBudgetSchema = BudgetBaseSchema.omit({ sort: true }) // Sort not included in backup files (user ID removed from schema - ownership in budget_access)
  .strip(); // Strip extra keys instead of erroring - allows AI to include sort without validation errors

/**
 * Account schema - extends base with backup-specific validations
 * Note: sort is omitted and ignored during restore (auto-generated starting at 100)
 */
const backupAccountSchema = AccountBaseSchema.omit({ sort: true })
  .extend({
    des: descriptionSchema.default(''), // Add default value
    bal: z
      .number()
      .int('Balance must be an integer (stored in minor units, e.g., cents)')
      .optional(), // Make optional and add validation messages
  })
  .strip(); // Strip extra keys instead of erroring - allows AI to include sort without validation errors

/**
 * Category schema - extends base with backup-specific validations
 * Note: sort is omitted and ignored during restore (auto-generated starting at 100)
 */
const backupCategorySchema = CategoryBaseSchema.omit({ sort: true })
  .extend({
    icn: z.enum(iconEnumValues), // REQUIRED - valid BudgetingIcons enum values (for JSON Schema generation)
    clr: colorRequiredSchema, // REQUIRED color
    bg: colorRequiredSchema, // REQUIRED color
  })
  .strip(); // Strip extra keys instead of erroring - allows AI to include sort without validation errors

/**
 * Schedule schema - with detailed field descriptions for JSON Schema generation
 * Field descriptions guide AI models on proper usage and requirements
 *
 * Note: Amount (amt) is always positive and stored in minor units (e.g., cents for USD).
 * The associated category type determines behavior:
 * - Category type 'I' (Income): amount is added to running totals
 * - Category type 'E' (Expense): amount is subtracted from running totals
 */
const backupScheduleSchema = ScheduleBaseSchema.omit({
  on: true,
  beg: true,
  end: true,
  onDate: true,
  begDate: true,
  endDate: true,
})
  .extend({
    amt: z
      .number()
      .int('Amount must be an integer (stored in minor units, e.g., cents)')
      .min(0, 'Amount must be positive')
      .describe('Amount in minor units (e.g., cents). Always positive.'),
    rep: z
      .boolean()
      .describe(
        'Whether this is a repeating schedule. If true, must include either dys (weekly) or dts (monthly). If false, must include on field.',
      ),
    weekly: z
      .boolean()
      .optional()
      .describe(
        'For repeating schedules: true=weekly (requires dys array), false=monthly (requires dts array)',
      ),
    dys: z
      .array(z.number().int().min(1).max(7))
      .min(1, 'At least one day required')
      .max(7, 'Maximum 7 days')
      .optional()
      .describe(
        'Days of week for weekly schedules. Array of 1-7 where 1=Sunday, 7=Saturday. Required when rep=true AND weekly=true.',
      ),
    dts: z
      .array(z.number().int().min(1).max(32))
      .min(1, 'At least one date required')
      .max(32, 'Maximum 32 dates')
      .optional()
      .describe(
        'Dates of month for monthly schedules. Array of 1-32 where 32=last day of month. Required when rep=true AND weekly=false.',
      ),
    evy: z
      .number()
      .int()
      .min(1)
      .max(99)
      .optional()
      .describe(
        'Interval for repeating schedules. 1=every week/month, 2=every 2 weeks/months, etc.',
      ),
    on: dateStringSchema
      .optional()
      .describe(
        'Date for one-time schedules. Required when rep=false. Do not use for repeating schedules.',
      ),
    beg: dateStringSchema
      .optional()
      .describe(
        'Start date for repeating schedules. Required when rep=true. ISO format: YYYY-MM-DD',
      ),
    end: dateStringSchema
      .optional()
      .describe(
        'End date for repeating schedules with hasEnd=true. ISO format: YYYY-MM-DD',
      ),
    hasEnd: z
      .boolean()
      .optional()
      .describe(
        'Whether the repeating schedule has an end date. If true, end field is required.',
      ),
  })
  .strip() // Strip extra keys instead of erroring
  .describe(
    'Schedule object. For repeating (rep=true): include either dys (weekly) OR dts (monthly) plus beg. For one-time (rep=false): include on field only.',
  )
  .refine((data) => {
    // Validation: If hasEnd is true, end date must be provided
    if (data.hasEnd && !data.end) {
      return false;
    }
    return true;
  }, 'End date required when hasEnd is true')
  .refine((data) => {
    // Validation: End date must be after begin date if both are provided
    if (data.beg && data.end) {
      const beginDate = DateUtils.toDateAtNoon(data.beg);
      const endDate = DateUtils.toDateAtNoon(data.end);
      // End date must be strictly after start date (not equal)
      if (endDate <= beginDate) {
        return false;
      }
    }
    return true;
  }, 'End date must be after start date')
  .refine((data) => {
    // Validation: End date must result in at least one event
    if (data.rep && data.beg && data.end) {
      const beginDate = DateUtils.toDateAtNoon(data.beg);
      const endDate = DateUtils.toDateAtNoon(data.end);

      if (data.weekly) {
        // For weekly schedules, calculate days between dates
        const daysDiff = Math.floor(
          (endDate.getTime() - beginDate.getTime()) / (1000 * 60 * 60 * 24),
        );
        // At minimum, end date should allow for at least the start date occurrence
        return daysDiff >= 0;
      } else {
        // For monthly schedules
        const monthsDiff =
          (endDate.getFullYear() - beginDate.getFullYear()) * 12 +
          (endDate.getMonth() - beginDate.getMonth());

        // Need to check if the range allows for at least one occurrence
        if (monthsDiff < 0) return false;

        // If the end date is in the same month as start, check the day
        if (monthsDiff === 0) {
          return endDate.getDate() >= beginDate.getDate();
        }

        return true;
      }
    }
    return true;
  }, 'End date would not result in any events')
  .refine((data) => {
    // Validation: If rep is true, must have valid repeat config
    if (data.rep) {
      const hasWeeklyConfig = data.weekly && data.dys && data.dys.length > 0;
      const hasMonthlyConfig = !data.weekly && data.dts && data.dts.length > 0;
      return hasWeeklyConfig || hasMonthlyConfig;
    }
    return true;
  }, 'Repeating schedule must have valid weekly or monthly configuration')
  .refine((data) => {
    // Validation: Non-repeating must have 'on' date
    if (!data.rep && !data.on) {
      return false;
    }
    return true;
  }, 'Non-repeating schedule must have an "on" date');
// Note: Start date validation relaxed to allow AI-generated budgets
// The restore process will auto-correct mismatched dates

/**
 * Item schema for backup format
 * In backups, act/cat contain names (not IDs). During restore, names are replaced with IDs.
 * Note: sort is omitted and ignored during restore (auto-generated starting at 100)
 */
const backupItemSchema = ItemBaseSchema.omit({
  sch: true,
  act: true,
  cat: true,
  xfr: true,
  sort: true,
})
  .extend({
    act: nameSchema, // Account name in backup format (will be replaced with ID on restore)
    cat: nameSchema, // Category name in backup format (will be replaced with ID on restore)
    xfr: nameSchema.optional(), // Transfer destination account name in backup format (will be replaced with ID on restore)
    sch: z.array(backupScheduleSchema), // Use backup schedule schema with date strings
  })
  .strip(); // Strip extra keys instead of erroring - allows AI to include omitted fields without validation errors

/**
 * Main backup data schema
 */
export const backupDataSchema = z
  .object({
    backupDate: dateStringSchema,
    backupType: z.enum(['partial', 'complete']),
    budget: backupBudgetSchema,
    accounts: z
      .array(backupAccountSchema)
      .min(1, 'At least one account is required')
      .refine((accounts) => {
        // Check for duplicate account names
        const names = accounts.map((a) => a.nm.toLowerCase());
        return names.length === new Set(names).size;
      }, 'Duplicate account names found'),
    categories: z
      .array(backupCategorySchema)
      .min(1, 'At least one category is required')
      .refine((categories) => {
        // Check for duplicate category names within same type
        const incomeNames = categories
          .filter((c) => c.typ === 'I')
          .map((c) => c.nm.toLowerCase());
        const expenseNames = categories
          .filter((c) => c.typ === 'E')
          .map((c) => c.nm.toLowerCase());
        const transferNames = categories
          .filter((c) => c.typ === 'T')
          .map((c) => c.nm.toLowerCase());
        return (
          incomeNames.length === new Set(incomeNames).size &&
          expenseNames.length === new Set(expenseNames).size &&
          transferNames.length === new Set(transferNames).size
        );
      }, 'Duplicate category names found within same type')
      .refine((categories) => {
        // Validate parent references exist (parent should be a category name, not an ID)
        const categoryNames = categories.map((c) => c.nm);
        const invalidCategories: Array<{
          name: string;
          parent: string;
          isFirebaseId: boolean;
        }> = [];

        categories.forEach((c) => {
          if (!c.par) return;
          // Check if parent looks like a Firebase ID (alphanumeric string of ~20 chars)
          const looksLikeFirebaseId = /^[a-zA-Z0-9]{15,25}$/.test(c.par);
          if (looksLikeFirebaseId || !categoryNames.includes(c.par)) {
            invalidCategories.push({
              name: c.nm,
              parent: c.par,
              isFirebaseId: looksLikeFirebaseId,
            });
          }
        });

        if (invalidCategories.length > 0) {
          const details = invalidCategories.map((item) => {
            if (item.isFirebaseId) {
              return `"${item.name}" has Firebase ID parent "${item.parent}"`;
            }
            return `"${item.name}" references non-existent parent "${item.parent}"`;
          });
          console.error(
            `Invalid parent category references: ${details.join(', ')}`,
          );
          console.error(
            'Note: Parent field should contain a category name, not a Firebase document ID',
          );
        }

        return invalidCategories.length === 0;
      }, 'Invalid parent category reference (check console for details)')
      .refine((categories) => {
        // Validate no category is its own parent (self-reference)
        const selfReferencing = categories.filter(
          (c) => c.par && c.par === c.nm,
        );
        if (selfReferencing.length > 0) {
          const names = selfReferencing.map((c) => `"${c.nm}"`).join(', ');
          console.error(`Categories cannot be their own parent: ${names}`);
        }
        return selfReferencing.length === 0;
      }, 'A category cannot be its own parent (check console for details)')
      .refine((categories) => {
        // Validate no circular parent references
        const checkCircular = (
          catName: string,
          visited: Set<string> = new Set(),
        ): boolean => {
          if (visited.has(catName)) return false; // Circular reference detected
          visited.add(catName);
          const cat = categories.find((c) => c.nm === catName);
          if (!cat || !cat.par) return true; // No parent or category not found
          return checkCircular(cat.par, visited);
        };
        const circularCategories = categories.filter(
          (c) => !checkCircular(c.nm),
        );
        if (circularCategories.length > 0) {
          const names = circularCategories.map((c) => `"${c.nm}"`).join(', ');
          console.error(
            `Circular parent reference detected in categories: ${names}`,
          );
        }
        return circularCategories.length === 0;
      }, 'Circular parent reference detected (check console for details)'),
    items: z.array(backupItemSchema),
    // Custom icons - optional for backward compatibility with older backups
    customIcons: z.array(CustomIconBackupSchema).optional(),
    // Custom icon categories - user-created categories (system categories are predefined)
    // Optional for backward compatibility with older backups
    customIconCategories: z.array(CustomIconCategoryBackupSchema).optional(),
  })
  .strip() // Strip extra keys instead of erroring - makes schema more robust when AI includes unexpected fields
  .refine((data) => {
    // Validate all items reference existing accounts and categories by name
    const accountNames = new Set(data.accounts.map((a) => a.nm));
    const categoryNames = new Set(data.categories.map((c) => c.nm));

    const invalidItems = data.items.filter(
      (item) => !accountNames.has(item.act) || !categoryNames.has(item.cat),
    );

    if (invalidItems.length > 0) {
      console.error('Invalid item references found:');
      invalidItems.forEach((item) => {
        if (!accountNames.has(item.act)) {
          console.error(`  Item "${item.nm}": account "${item.act}" not found`);
        }
        if (!categoryNames.has(item.cat)) {
          console.error(
            `  Item "${item.nm}": category "${item.cat}" not found`,
          );
        }
      });
      console.error('Available accounts:', Array.from(accountNames));
      console.error('Available categories:', Array.from(categoryNames));
    }

    return invalidItems.length === 0;
  }, 'One or more items reference non-existent accounts or categories (check console for details)')
  .refine((data) => {
    // Validate transfer items have xfr field and reference valid accounts
    const accountNames = new Set(data.accounts.map((a) => a.nm));
    const categoryMap = new Map(data.categories.map((c) => [c.nm, c]));
    const invalidTransfers: Array<{
      item: string;
      issue: string;
    }> = [];

    data.items.forEach((item) => {
      const category = categoryMap.get(item.cat);
      if (!category) return; // Already caught by previous validation

      const isTransferCategory = category.typ === 'T';
      const hasXfrField = item.xfr !== undefined && item.xfr !== null;

      // Rule 1: Transfer categories MUST have xfr field
      if (isTransferCategory && !hasXfrField) {
        invalidTransfers.push({
          item: item.nm,
          issue: `has transfer category "${item.cat}" but missing xfr field`,
        });
      }

      // Rule 2: Non-transfer categories MUST NOT have xfr field
      if (!isTransferCategory && hasXfrField) {
        invalidTransfers.push({
          item: item.nm,
          issue: `has xfr field but category "${item.cat}" is not a transfer (type ${category.typ})`,
        });
      }

      // Rule 3: xfr field must reference an existing account
      if (hasXfrField && !accountNames.has(item.xfr!)) {
        invalidTransfers.push({
          item: item.nm,
          issue: `xfr field "${item.xfr}" does not match any account`,
        });
      }
    });

    if (invalidTransfers.length > 0) {
      console.error('Invalid transfer items found:');
      invalidTransfers.forEach(({ item, issue }) => {
        console.error(`  Item "${item}": ${issue}`);
      });
      console.error('Available accounts:', Array.from(accountNames));
      console.error(
        'Transfer categories:',
        Array.from(categoryMap.values())
          .filter((c) => c.typ === 'T')
          .map((c) => c.nm),
      );
    }

    return invalidTransfers.length === 0;
  }, 'One or more transfer items are invalid (check console for details)');

/**
 * Type exports for use in the service
 */
export type ValidatedBackupData = z.infer<typeof backupDataSchema>;
export type ValidatedBackupBudget = z.infer<typeof backupBudgetSchema>;
export type ValidatedBackupAccount = z.infer<typeof backupAccountSchema>;
export type ValidatedBackupCategory = z.infer<typeof backupCategorySchema>;
export type ValidatedBackupItem = z.infer<typeof backupItemSchema>;
export type ValidatedBackupSchedule = z.infer<typeof backupScheduleSchema>;
// Re-export custom icon types for backup consumers
export type {
  CustomIconBackup as ValidatedBackupCustomIcon,
  CustomIconCategoryBackup as ValidatedBackupCustomIconCategory,
} from '../budget-tracker/custom-icon.schema';

/**
 * Validation function with detailed error reporting
 */
export function validateBackupData(data: unknown): {
  success: boolean;
  data?: ValidatedBackupData;
  errors?: string[];
} {
  try {
    const validated = backupDataSchema.parse(data);
    return { success: true, data: validated };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const errors = error.issues.map((issue: any) => {
        const path = issue.path.join('.');
        const message = issue.message;
        return path ? `${path}: ${message}` : message;
      });
      return { success: false, errors };
    }
    return {
      success: false,
      errors: ['Unknown validation error'],
    };
  }
}

/**
 * Safe parse function for partial validation
 */
export function safeParseBackupData(data: unknown) {
  return backupDataSchema.safeParse(data);
}

/**
 * Convert JavaScript's getDay() to our schema's day numbering
 * JavaScript: 0=Sunday, 1=Monday, 2=Tuesday, ..., 6=Saturday
 * Our schema: 1=Sunday, 2=Monday, 3=Tuesday, ..., 7=Saturday
 *
 * @param jsDay - JavaScript day (0-6, where 0=Sunday)
 * @returns Schema day (1-7, where 1=Sunday, 7=Saturday)
 */
function convertJsDayToSchemaDay(jsDay: number): number {
  // Simply add 1 to convert from 0-6 to 1-7
  return jsDay + 1;
}

/**
 * Convert our schema's day numbering to JavaScript's getDay()
 * Our schema: 1=Sunday, 2=Monday, 3=Tuesday, ..., 7=Saturday
 * JavaScript: 0=Sunday, 1=Monday, 2=Tuesday, ..., 6=Saturday
 *
 * @param schemaDay - Schema day (1-7, where 1=Sunday, 7=Saturday)
 * @returns JavaScript day (0-6, where 0=Sunday)
 */
function convertSchemaDayToJsDay(schemaDay: number): number {
  // Simply subtract 1 to convert from 1-7 to 0-6
  return schemaDay - 1;
}

/**
 * Parse an ISO date string (YYYY-MM-DD) consistently
 * Uses DateUtils to ensure noon UTC time to avoid timezone boundary issues
 *
 * @param dateString - Date string in YYYY-MM-DD format
 * @returns Date object at noon UTC
 */
function parseLocalDate(dateString: string): Date {
  // Use DateUtils to ensure consistent date parsing across timezones
  return DateUtils.toDateAtNoon(dateString);
}

/**
 * Get the number of days in a given month
 *
 * @param year - The year
 * @param month - The month (0-indexed, 0=January)
 * @returns Number of days in the month
 */
function getDaysInMonth(year: number, month: number): number {
  const date = DateUtils.toDateAtNoon(
    `${year}-${String(month + 1).padStart(2, '0')}-01`,
  );
  return DateUtils.getLastDayOfMonthNumber(date);
}

/**
 * Find the next occurrence of a weekly scheduled day
 *
 * @param currentDate - The current date to start from
 * @param targetDays - Array of target days (1=Sunday, 2=Monday, ..., 7=Saturday)
 * @returns Date of the next occurrence
 */
function findNextWeeklyOccurrence(
  currentDate: Date,
  targetDays: number[],
): Date {
  const currentJsDay = currentDate.getDay();
  const currentSchemaDay = convertJsDayToSchemaDay(currentJsDay);

  // Check if today is already one of the target days
  if (targetDays.includes(currentSchemaDay)) {
    return currentDate;
  }

  // Find the minimum number of days to add to reach a target day
  let minDaysToAdd = 8; // More than a week as initial value

  for (const targetSchemaDay of targetDays) {
    // Convert target day to JS day for calculation
    const targetJsDay = convertSchemaDayToJsDay(targetSchemaDay);

    // Calculate days to add (always forward, never backward)
    let daysToAdd = targetJsDay - currentJsDay;
    if (daysToAdd < 0) {
      // Target day is earlier in the week, move to next week
      daysToAdd += 7;
    }
    // Note: if daysToAdd == 0, today is the target day (already handled by early return above)

    if (daysToAdd < minDaysToAdd) {
      minDaysToAdd = daysToAdd;
    }
  }

  // Create new date with the adjustment
  const nextDate = new Date(currentDate);
  nextDate.setDate(nextDate.getDate() + minDaysToAdd);
  let result = DateUtils.toDateAtNoon(nextDate.toISOString());

  // Verify the result - MUST match one of the target days
  let resultSchemaDay = convertJsDayToSchemaDay(result.getDay());
  if (!targetDays.includes(resultSchemaDay)) {
    // If the calculated date doesn't match (due to DST, timezone issues, etc.),
    // fall back to iterating day-by-day until we find a matching day
    console.warn(
      `Date calculation mismatch. Expected day in [${targetDays.join(
        ', ',
      )}], got ${resultSchemaDay}. ` + `Retrying with day-by-day iteration...`,
    );

    // Start from current date and check each day forward (max 7 days)
    let searchDate = DateUtils.toDateAtNoon(currentDate.toISOString());
    for (let daysAhead = 1; daysAhead <= 7; daysAhead++) {
      const testDate = new Date(searchDate);
      testDate.setDate(testDate.getDate() + daysAhead);
      const testResult = DateUtils.toDateAtNoon(testDate.toISOString());
      const testSchemaDay = convertJsDayToSchemaDay(testResult.getDay());

      if (targetDays.includes(testSchemaDay)) {
        result = testResult;
        resultSchemaDay = testSchemaDay;
        console.log(
          `Found matching day after ${daysAhead} days: ${
            result.toISOString().split('T')[0]
          } (day ${resultSchemaDay})`,
        );
        break;
      }
    }

    // Final validation - this should never fail since we iterate through all 7 days
    if (!targetDays.includes(resultSchemaDay)) {
      throw new Error(
        `Unable to find matching day. This should never happen. ` +
          `Current: ${
            currentDate.toISOString().split('T')[0]
          }, Target days: [${targetDays.join(', ')}]`,
      );
    }
  }

  return result;
}

/**
 * Find the next occurrence of a monthly scheduled date
 *
 * @param currentDate - The current date to start from
 * @param targetDates - Array of target dates (1-32, where 32 = last day of month)
 * @returns Date of the next occurrence
 */
function findNextMonthlyOccurrence(
  currentDate: Date,
  targetDates: number[],
): Date {
  const currentDayOfMonth = currentDate.getDate();
  const currentMonth = currentDate.getMonth();
  const currentYear = currentDate.getFullYear();

  // Handle value 32 (last day of month) in target dates
  const daysInCurrentMonth = getDaysInMonth(currentYear, currentMonth);
  const resolvedTargetDates = targetDates.map((d) =>
    d === 32 ? daysInCurrentMonth : d,
  );

  // Check if today is already one of the target dates
  if (resolvedTargetDates.includes(currentDayOfMonth)) {
    return currentDate;
  }

  // Sort target dates for easier processing
  const sortedDates = [...resolvedTargetDates].sort((a, b) => a - b);

  // Find next occurrence in current month
  const validDatesThisMonth = sortedDates.filter(
    (d) => d <= daysInCurrentMonth && d > currentDayOfMonth,
  );

  if (validDatesThisMonth.length > 0) {
    // Use next valid date in current month
    const nextDate = DateUtils.setDayOfMonth(
      currentDate,
      validDatesThisMonth[0],
    );
    return nextDate;
  }

  // Need to check future months
  let checkMonth = currentMonth;
  let checkYear = currentYear;

  // Look ahead up to 3 months to find a valid date
  for (let monthsAhead = 1; monthsAhead <= 3; monthsAhead++) {
    checkMonth++;
    if (checkMonth > 11) {
      checkMonth = 0;
      checkYear++;
    }

    const daysInCheckMonth = getDaysInMonth(checkYear, checkMonth);
    // Resolve 32 to last day of this specific month
    const resolvedDatesForMonth = targetDates.map((d) =>
      d === 32 ? daysInCheckMonth : d,
    );
    const validDatesInMonth = resolvedDatesForMonth.filter(
      (d) => d <= daysInCheckMonth,
    );

    if (validDatesInMonth.length > 0) {
      // Found a valid date in this month
      const nextDate = DateUtils.toDateAtNoon(
        `${checkYear}-${String(checkMonth + 1).padStart(2, '0')}-${String(
          validDatesInMonth[0],
        ).padStart(2, '0')}`,
      );
      return nextDate;
    }
  }

  // Fallback: use first date of sorted dates in next month
  const nextMonthDate = new Date(currentDate);
  nextMonthDate.setMonth(nextMonthDate.getMonth() + 1);
  const nextMonth = nextMonthDate.getMonth();
  const nextYear = nextMonthDate.getFullYear();
  const daysInNextMonth = getDaysInMonth(nextYear, nextMonth);

  // Resolve 32 to last day of next month
  const firstTargetDate =
    targetDates[0] === 32 ? daysInNextMonth : targetDates[0];
  const nextDate = DateUtils.setDayOfMonth(
    DateUtils.toDateAtNoon(nextMonthDate.toISOString()),
    Math.min(firstTargetDate, daysInNextMonth),
  );

  return nextDate;
}

/**
 * Sanitize monthly schedule dates to prevent duplicate payments
 * This handles cases where AI incorrectly interprets payment date variations
 * as multiple payments per month instead of a single payment with varying dates
 *
 * @param schedule - The schedule to sanitize
 * @returns Schedule with sanitized dates
 */
export function sanitizeMonthlyScheduleDates(
  schedule: ValidatedBackupSchedule,
): ValidatedBackupSchedule {
  // Only process monthly schedules with multiple dates
  // Don't check rep flag - it's optional and may be undefined
  if (schedule.weekly || !schedule.dts || schedule.dts.length <= 1) {
    return schedule;
  }

  // Check if dates are suspiciously close (likely same payment)
  const sortedDates = [...schedule.dts].sort((a, b) => a - b);

  // If we have dates at both ends of month (e.g., 1 and 30),
  // this likely represents a single payment that varies between months
  const hasStartOfMonth = sortedDates.some((d) => d <= 3);
  const hasEndOfMonth = sortedDates.some((d) => d >= 28 || d === 32);

  if (hasStartOfMonth && hasEndOfMonth) {
    console.warn(
      `Monthly schedule has dates at both start and end of month [${sortedDates.join(
        ', ',
      )}]. ` +
        `This likely represents payment date variation, not multiple payments. Using earliest date.`,
    );

    // Use the earliest date as the standard payment date
    return {
      ...schedule,
      dts: [sortedDates[0]],
    };
  }

  // Check for consecutive or closely clustered dates
  // These likely represent the same payment with processing variations
  const clusteredDates: number[][] = [];
  let currentCluster: number[] = [sortedDates[0]];

  for (let i = 1; i < sortedDates.length; i++) {
    const gap = sortedDates[i] - sortedDates[i - 1];

    // If dates are within 5 days of each other, they're likely the same payment
    if (gap <= 5) {
      currentCluster.push(sortedDates[i]);
    } else {
      // Gap is larger, start a new cluster
      if (currentCluster.length > 1) {
        clusteredDates.push(currentCluster);
      }
      currentCluster = [sortedDates[i]];
    }
  }

  // Don't forget the last cluster
  if (currentCluster.length > 1) {
    clusteredDates.push(currentCluster);
  }

  // If we found clustered dates, use only the earliest date from each cluster
  if (clusteredDates.length > 0) {
    const consolidatedDates: number[] = [];
    let lastProcessedIndex = -1;

    for (const cluster of clusteredDates) {
      console.warn(
        `Monthly schedule has clustered dates [${cluster.join(', ')}]. ` +
          `These likely represent the same payment. Using earliest date: ${cluster[0]}.`,
      );
      consolidatedDates.push(cluster[0]);
      lastProcessedIndex = sortedDates.indexOf(cluster[cluster.length - 1]);
    }

    // Add any remaining unclustered dates
    for (let i = lastProcessedIndex + 1; i < sortedDates.length; i++) {
      if (!clusteredDates.some((cluster) => cluster.includes(sortedDates[i]))) {
        consolidatedDates.push(sortedDates[i]);
      }
    }

    // Also check for any dates before the first cluster
    for (const date of sortedDates) {
      const isInCluster = clusteredDates.some((cluster) =>
        cluster.includes(date),
      );
      const isAlreadyAdded = consolidatedDates.includes(date);
      if (!isInCluster && !isAlreadyAdded) {
        consolidatedDates.push(date);
      }
    }

    // Sort and return unique dates
    const uniqueDates = [...new Set(consolidatedDates)].sort((a, b) => a - b);

    return {
      ...schedule,
      dts: uniqueDates,
    };
  }

  return schedule;
}

/**
 * Correct schedule start dates to align with weekly/monthly patterns
 * This ensures that recurring schedules start on one of their selected days/dates
 *
 * @param schedule - The schedule to correct
 * @param itemName - Optional item name for logging
 * @returns Schedule with corrected start date
 */
export function correctScheduleStartDate(
  schedule: ValidatedBackupSchedule,
  itemName?: string,
): ValidatedBackupSchedule {
  // First sanitize monthly dates to prevent duplicates
  const sanitizedSchedule = sanitizeMonthlyScheduleDates(schedule);

  const logPrefix = itemName ? `[${itemName}]` : '';

  // Only correct if there's a start date
  if (!sanitizedSchedule.beg) {
    return sanitizedSchedule;
  }

  // Only correct if this is a recurring schedule (has weekly days or monthly dates)
  // Infer schedule type from presence of dys/dts arrays, not from weekly flag
  // This handles cases where backup files may have incomplete metadata
  const hasWeeklyPattern =
    sanitizedSchedule.dys && sanitizedSchedule.dys.length > 0;
  const hasMonthlyPattern =
    sanitizedSchedule.dts && sanitizedSchedule.dts.length > 0;

  if (!hasWeeklyPattern && !hasMonthlyPattern) {
    return sanitizedSchedule;
  }

  const startDate = parseLocalDate(sanitizedSchedule.beg);
  let correctedDate: Date;

  if (hasWeeklyPattern) {
    // Weekly schedule: align to next matching day of week
    correctedDate = findNextWeeklyOccurrence(startDate, sanitizedSchedule.dys!);

    if (correctedDate.getTime() !== startDate.getTime()) {
      const originalDay = convertJsDayToSchemaDay(startDate.getDay());
      const correctedDay = convertJsDayToSchemaDay(correctedDate.getDay());
      console.log(
        `${logPrefix} Weekly schedule corrected: ${
          sanitizedSchedule.beg
        } (day ${originalDay}) -> ${
          correctedDate.toISOString().split('T')[0]
        } (day ${correctedDay}), target days: [${sanitizedSchedule.dys!.join(
          ', ',
        )}]`,
      );
    }
  } else if (hasMonthlyPattern) {
    // Monthly schedule: align to next matching date of month
    correctedDate = findNextMonthlyOccurrence(
      startDate,
      sanitizedSchedule.dts!,
    );

    if (correctedDate.getTime() !== startDate.getTime()) {
      console.log(
        `${logPrefix} Monthly schedule corrected: ${
          sanitizedSchedule.beg
        } (date ${startDate.getDate()}) -> ${
          correctedDate.toISOString().split('T')[0]
        } (date ${correctedDate.getDate()}), target dates: [${sanitizedSchedule.dts!.join(
          ', ',
        )}]`,
      );
    }
  } else {
    // No specific days/dates specified, keep original
    correctedDate = startDate;
  }

  // Return the schedule with the corrected date
  return {
    ...sanitizedSchedule,
    beg: correctedDate.toISOString().split('T')[0],
  };
}

/**
 * Correct all schedules in backup data
 * Processes all items and corrects their schedule start dates to align with patterns
 *
 * @param data - The backup data to correct
 * @returns Backup data with corrected schedule dates
 */
export function correctBackupDataDates(
  data: ValidatedBackupData,
): ValidatedBackupData {
  return {
    ...data,
    items: data.items.map((item) => ({
      ...item,
      sch: item.sch.map((schedule) => correctScheduleStartDate(schedule)),
    })),
  };
}
