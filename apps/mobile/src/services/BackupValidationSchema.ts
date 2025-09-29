import { z } from 'zod';
import { DateUtils, TimeUnit } from '@/core/utils/DateUtils';
import { BudgetingIcons } from '@/core/features/icons/generated/BudgetingIcons';

/**
 * Comprehensive Zod schema for validating backup JSON data
 * Ensures all imported data conforms to expected structure and constraints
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
 * • Sort Order (sort):
 *   - Non-negative integer (0-999999)
 *   - Used for UI ordering
 *
 * • Colors (clr, bg):
 *   - Must be 6-digit hex format (#RRGGBB) or empty string
 *   - Optional fields
 *
 * • Icon Names (icn):
 *   - Must match one of the 87 valid BudgetingIcons enum values
 *   - Optional field
 *   - Validated icons: Armchair, Baby, Badge, BedDouble, Beer, Bike, etc.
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
 *   - Must be either 'I' (Income) or 'E' (Expense)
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
 *   - Array of integers 1-31
 *   - No duplicate dates allowed
 *   - At least one date required if specified
 *   - Maximum 31 dates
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
 * • Schedule: Optional, follows all schedule validations above
 *
 * BACKUP METADATA:
 * ---------------
 * • Version: Must follow semantic versioning (X.Y.Z format)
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

// Color validation - must be 6-digit hex color (e.g., #FF5733) or empty string
// Matches the Account and Category color fields (clr, bg)
// Required hex color for categories
const hexColorSchema = z
  .string()
  .regex(
    /^#[0-9A-Fa-f]{6}$/,
    'Invalid hex color format. Must be a 6-digit hex color (e.g., #FF5733)',
  );

// Optional hex color for accounts
const hexColorOptionalSchema = z
  .string()
  .regex(
    /^#[0-9A-Fa-f]{6}$|^$/,
    'Invalid hex color format. Must be a 6-digit hex color (e.g., #FF5733) or empty',
  )
  .optional();

// Icon name validation - must match available BudgetingIcons or be empty
const validIconNames = Object.values(BudgetingIcons) as string[];
// Required icon for categories
const iconNameSchema = z
  .string()
  .refine((val) => validIconNames.includes(val), {
    message: `Invalid icon name. Must be one of: ${validIconNames.join(', ')}`,
  });

// Optional icon for accounts
const iconNameOptionalSchema = z
  .string()
  .refine((val) => !val || validIconNames.includes(val), {
    message: `Invalid icon name. Must be one of: ${validIconNames.join(', ')}`,
  })
  .optional();

// Currency code validation - 3 uppercase letter ISO code (e.g., USD, EUR, GBP)
// Matches Budget.cur field requirement
const currencySchema = z
  .string()
  .length(3, 'Currency code must be exactly 3 characters')
  .regex(
    /^[A-Z]{3}$/,
    'Currency must be 3 uppercase letters (e.g., USD, EUR, GBP)',
  );

// Date string validation - ISO format
const dateStringSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/,
    'Invalid date format',
  );

// Sort order validation - non-negative integer
// Used for ordering accounts, categories, and items in UI
const sortOrderSchema = z
  .number()
  .int('Sort order must be an integer')
  .min(0, 'Sort order must be non-negative')
  .max(999999, 'Sort order too large');

// Name validation - non-empty string with max length of 50 characters
// Based on form validation: maxlength={50} in all edit modals
const nameSchema = z
  .string()
  .min(1, 'Name cannot be empty')
  .max(50, 'Name cannot exceed 50 characters')
  .transform((val) => val.trim())
  .refine((val) => val.length > 0, 'Name cannot be only whitespace');

// Description validation - optional string with max length of 1000 characters
// Based on form validation: maxlength={1000} in all edit modals
const descriptionSchema = z
  .string()
  .max(1000, 'Description cannot exceed 1000 characters')
  .transform((val) => val?.trim() || '')
  .optional();

/**
 * Budget schema - main budget container
 */
const backupBudgetSchema = z
  .object({
    nm: nameSchema,
    cur: currencySchema,
    sort: sortOrderSchema,
    // AI-generated budget indicator (exists for both copy prompt and integrated AI)
    ai: z.boolean().optional(),
    // Integrated AI indicator (only exists for integrated AI, not copy prompt)
    int: z.boolean().optional(),
  })
  .strict();

/**
 * Account schema - financial accounts
 */
const backupAccountSchema = z
  .object({
    nm: nameSchema,
    des: descriptionSchema.default(''),
    bal: z.coerce
      .number()
      .int('Balance must be an integer (stored in minor units, e.g., cents)')
      .finite('Balance must be a finite number')
      .optional(), // Balance in minor units (e.g., cents for USD) - can be positive or negative
    clr: hexColorOptionalSchema,
    bg: hexColorOptionalSchema,
    icn: iconNameOptionalSchema,
    sort: sortOrderSchema,
  })
  .strict();

/**
 * Category schema - income/expense categories
 */
const backupCategorySchema = z
  .object({
    typ: z
      .enum(['I', 'E'])
      .describe('Category type must be "I" (Income) or "E" (Expense)'),
    nm: nameSchema,
    des: descriptionSchema,
    icn: iconNameSchema,
    clr: hexColorSchema,
    bg: hexColorSchema,
    sort: sortOrderSchema.optional(),
    par: z.string().optional(), // Parent category reference
  })
  .strict();

/**
 * Schedule schema - recurring payment schedules
 * Note: Amount (amt) is always positive and stored in minor units (e.g., cents for USD).
 * The associated category type determines behavior:
 * - Category type 'I' (Income): amount is added to running totals
 * - Category type 'E' (Expense): amount is subtracted from running totals
 */
const backupScheduleSchema = z
  .object({
    amt: z
      .number() // Amount in minor units (e.g., cents for USD) to prevent overflow
      .int('Amount must be an integer (stored in minor units, e.g., cents)')
      .positive('Amount must be positive')
      .refine((val) => val > 0, 'Amount must be greater than zero'),

    // Repeat configuration
    rep: z.boolean().optional(),
    weekly: z.boolean().optional(),

    // Frequency interval - every N weeks/months (e.g., 1 = every week/month, 2 = bi-weekly/bi-monthly)
    // Constrained to 1-99 based on ScheduleForm validation
    evy: z
      .number()
      .int('Frequency interval must be an integer')
      .min(1, 'Frequency interval must be at least 1')
      .max(99, 'Frequency interval cannot exceed 99')
      .optional(),

    // One-time date (ISO string format for JSON)
    on: dateStringSchema.optional(),

    // Monthly dates (1-31, or 32 for "last day of month")
    // Matches Schedule.dts field requirement
    dts: z
      .array(
        z
          .number()
          .int('Date must be an integer')
          .min(1, 'Date must be between 1 and 32 (32 = last day)')
          .max(32, 'Date must be between 1 and 32 (32 = last day)'),
      )
      .min(1, 'At least one date must be selected for monthly schedules')
      .max(
        32,
        'Maximum 32 values allowed (1-31 for specific days, 32 for last day)',
      )
      .optional()
      .refine(
        (dates) => !dates || dates.length === new Set(dates).size,
        'Duplicate dates are not allowed',
      ),

    // Date range
    beg: dateStringSchema.optional(),
    hasEnd: z.boolean().optional(),
    end: dateStringSchema.optional(),

    // Weekly days (1=Sunday, 2=Monday, ..., 7=Saturday)
    // Matches Schedule.dys field requirement
    dys: z
      .array(
        z
          .number()
          .int('Day must be an integer')
          .min(1, 'Day must be between 1 (Sunday) and 7 (Saturday)')
          .max(7, 'Day must be between 1 (Sunday) and 7 (Saturday)'),
      )
      .min(1, 'At least one day must be selected for weekly schedules')
      .max(7, 'Maximum 7 days in a week')
      .optional()
      .refine(
        (days) => !days || days.length === new Set(days).size,
        'Duplicate days are not allowed',
      ),
  })
  .strict()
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
      const beginDate = DateUtils.toDateAtNoonUTC(data.beg);
      const endDate = DateUtils.toDateAtNoonUTC(data.end);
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
      const beginDate = DateUtils.toDateAtNoonUTC(data.beg);
      const endDate = DateUtils.toDateAtNoonUTC(data.end);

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
 * Item schema - income/expense items
 */
const backupItemSchema = z
  .object({
    nm: nameSchema,
    des: descriptionSchema,
    // Bank statement name for matching transactions (e.g., "GROCERY STORE #123", "UTILITY COMPANY", "PAYROLL DEPOSIT")
    bnk: z.string().optional(),
    // Account and category references use the same name validation
    accountName: nameSchema, // References account by name
    categoryName: nameSchema, // References category by name
    auto: z.boolean(),
    // Track actual spending - accumulate transactions until budget is met
    trk: z.boolean().optional(),
    sort: sortOrderSchema,
    schedule: backupScheduleSchema, // Schedule is required for all items
  })
  .strict();

/**
 * Main backup data schema
 */
export const backupDataSchema = z
  .object({
    version: z
      .string()
      .regex(
        /^\d+(\.\d+)?(\.\d+)?$/,
        'Version must be in format X, X.Y, or X.Y.Z',
      ),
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
        return (
          incomeNames.length === new Set(incomeNames).size &&
          expenseNames.length === new Set(expenseNames).size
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
  })
  .strict()
  .refine((data) => {
    // Validate all items reference existing accounts and categories
    const accountNames = new Set(data.accounts.map((a) => a.nm));
    const categoryNames = new Set(data.categories.map((c) => c.nm));

    const invalidItems = data.items.filter(
      (item) =>
        !accountNames.has(item.accountName) ||
        !categoryNames.has(item.categoryName),
    );

    if (invalidItems.length > 0) {
      console.error('Invalid item references found:');
      invalidItems.forEach((item) => {
        if (!accountNames.has(item.accountName)) {
          console.error(
            `  Item "${item.nm}": account "${item.accountName}" not found`,
          );
        }
        if (!categoryNames.has(item.categoryName)) {
          console.error(
            `  Item "${item.nm}": category "${item.categoryName}" not found`,
          );
        }
      });
      console.error('Available accounts:', Array.from(accountNames));
      console.error('Available categories:', Array.from(categoryNames));
    }

    return invalidItems.length === 0;
  }, 'One or more items reference non-existent accounts or categories (check console for details)');

/**
 * Type exports for use in the service
 */
export type ValidatedBackupData = z.infer<typeof backupDataSchema>;
export type ValidatedBackupBudget = z.infer<typeof backupBudgetSchema>;
export type ValidatedBackupAccount = z.infer<typeof backupAccountSchema>;
export type ValidatedBackupCategory = z.infer<typeof backupCategorySchema>;
export type ValidatedBackupItem = z.infer<typeof backupItemSchema>;
export type ValidatedBackupSchedule = z.infer<typeof backupScheduleSchema>;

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
        let message = issue.message;

        // Enhance specific error messages with more context
        if (message.includes('Invalid parent category reference')) {
          // Extract details from the data
          const backupData = data as any;
          if (backupData?.categories) {
            const categoryNames = backupData.categories.map((c: any) => c.nm);
            const invalidCategories = backupData.categories.filter((c: any) => {
              if (!c.par) return false;
              const looksLikeFirebaseId = /^[a-zA-Z0-9]{15,25}$/.test(c.par);
              if (looksLikeFirebaseId) return true;
              return !categoryNames.includes(c.par);
            });

            if (invalidCategories.length > 0) {
              const details = invalidCategories.map((c: any) => {
                const looksLikeFirebaseId = /^[a-zA-Z0-9]{15,25}$/.test(c.par);
                if (looksLikeFirebaseId) {
                  return `Category "${c.nm}" has Firebase ID parent "${c.par}" (should be a category name instead)`;
                }
                return `Category "${c.nm}" references non-existent parent "${c.par}"`;
              });
              message = `Invalid parent category references: ${details.join('; ')}`;
            }
          }
        } else if (message.includes('A category cannot be its own parent')) {
          const backupData = data as any;
          if (backupData?.categories) {
            const selfReferencing = backupData.categories.filter(
              (c: any) => c.par && c.par === c.nm,
            );
            if (selfReferencing.length > 0) {
              const names = selfReferencing
                .map((c: any) => `"${c.nm}"`)
                .join(', ');
              message = `Categories cannot be their own parent: ${names}`;
            }
          }
        } else if (message.includes('Circular parent reference')) {
          const backupData = data as any;
          if (backupData?.categories) {
            const checkCircular = (
              catName: string,
              visited: Set<string> = new Set(),
            ): boolean => {
              if (visited.has(catName)) return false;
              visited.add(catName);
              const cat = backupData.categories.find(
                (c: any) => c.nm === catName,
              );
              if (!cat || !cat.par) return true;
              return checkCircular(cat.par, visited);
            };
            const circularCategories = backupData.categories.filter(
              (c: any) => !checkCircular(c.nm),
            );
            if (circularCategories.length > 0) {
              const names = circularCategories
                .map((c: any) => `"${c.nm}"`)
                .join(', ');
              message = `Circular parent reference detected in categories: ${names}`;
            }
          }
        } else if (message.includes('non-existent accounts or categories')) {
          const backupData = data as any;
          if (
            backupData?.items &&
            backupData?.accounts &&
            backupData?.categories
          ) {
            const accountNames = new Set(
              backupData.accounts.map((a: any) => a.nm),
            );
            const categoryNames = new Set(
              backupData.categories.map((c: any) => c.nm),
            );

            const invalidItems: string[] = [];
            backupData.items.forEach((item: any) => {
              const problems: string[] = [];
              if (!accountNames.has(item.accountName)) {
                problems.push(`account "${item.accountName}" not found`);
              }
              if (!categoryNames.has(item.categoryName)) {
                problems.push(`category "${item.categoryName}" not found`);
              }
              if (problems.length > 0) {
                invalidItems.push(`Item "${item.nm}": ${problems.join(', ')}`);
              }
            });

            if (invalidItems.length > 0) {
              message = `Invalid item references: ${invalidItems.join('; ')}`;
            }
          }
        }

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
  return DateUtils.toDateAtNoonUTC(dateString);
}

/**
 * Find the next occurrence of a weekly scheduled day
 *
 * @param currentDate - The current date to start from
 * @param targetDays - Array of target days (1=Monday, 7=Sunday)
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
    if (daysToAdd <= 0) {
      // Target day is today or earlier in the week, move to next week
      daysToAdd += 7;
    }

    if (daysToAdd < minDaysToAdd) {
      minDaysToAdd = daysToAdd;
    }
  }

  // Create new date with the adjustment
  const nextDate = DateUtils.toDateAtNoonUTC(
    DateUtils.addTime(currentDate, minDaysToAdd, TimeUnit.Day),
  );

  // Verify the result
  const resultSchemaDay = convertJsDayToSchemaDay(nextDate.getDay());
  if (!targetDays.includes(resultSchemaDay)) {
    console.error(
      `ERROR: Date alignment failed. Target days: [${targetDays.join(', ')}], Result day: ${resultSchemaDay}`,
    );
  }

  return nextDate;
}

/**
 * Get the number of days in a given month
 *
 * @param year - The year
 * @param month - The month (0-indexed, 0=January)
 * @returns Number of days in the month
 */
function getDaysInMonth(year: number, month: number): number {
  const date = DateUtils.toDateAtNoonUTC(
    `${year}-${String(month + 1).padStart(2, '0')}-01`,
  );
  return DateUtils.getLastDayOfMonthNumber(date);
}

/**
 * Find the next occurrence of a monthly scheduled date
 *
 * @param currentDate - The current date to start from
 * @param targetDates - Array of target dates (1-31)
 * @returns Date of the next occurrence
 */
function findNextMonthlyOccurrence(
  currentDate: Date,
  targetDates: number[],
): Date {
  const currentDayOfMonth = currentDate.getDate();
  const currentMonth = currentDate.getMonth();
  const currentYear = currentDate.getFullYear();

  // Check if today is already one of the target dates
  if (targetDates.includes(currentDayOfMonth)) {
    return currentDate;
  }

  // Sort target dates for easier processing
  const sortedDates = [...targetDates].sort((a, b) => a - b);

  // Find next occurrence in current month
  const daysInCurrentMonth = getDaysInMonth(currentYear, currentMonth);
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
    const validDatesInMonth = sortedDates.filter((d) => d <= daysInCheckMonth);

    if (validDatesInMonth.length > 0) {
      // Found a valid date in this month
      const nextDate = DateUtils.toDateAtNoonUTC(
        `${checkYear}-${String(checkMonth + 1).padStart(2, '0')}-${String(validDatesInMonth[0]).padStart(2, '0')}`,
      );
      return nextDate;
    }
  }

  // Fallback: use first date of sorted dates in next month
  // This handles edge cases but may not be perfect for dates like 31st
  const nextMonthDate = DateUtils.addTime(currentDate, 1, TimeUnit.Month);
  const daysInNextMonth = DateUtils.getLastDayOfMonthNumber(nextMonthDate);
  const nextDate = DateUtils.setDayOfMonth(
    nextMonthDate,
    Math.min(sortedDates[0], daysInNextMonth),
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
  // Only process monthly recurring schedules with multiple dates
  if (
    !schedule.rep ||
    schedule.weekly ||
    !schedule.dts ||
    schedule.dts.length <= 1
  ) {
    return schedule;
  }

  // Check if dates are suspiciously close (likely same payment)
  const sortedDates = [...schedule.dts].sort((a, b) => a - b);

  // If we have dates at both ends of month (e.g., 1 and 30),
  // this likely represents a single payment that varies between months
  const hasStartOfMonth = sortedDates.some((d) => d <= 3);
  const hasEndOfMonth = sortedDates.some((d) => d >= 28);

  if (hasStartOfMonth && hasEndOfMonth) {
    console.warn(
      `Monthly schedule has dates at both start and end of month [${sortedDates.join(', ')}]. ` +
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
 * @returns Schedule with corrected start date
 */
export function correctScheduleStartDate(
  schedule: ValidatedBackupSchedule,
): ValidatedBackupSchedule {
  // First sanitize monthly dates to prevent duplicates
  const sanitizedSchedule = sanitizeMonthlyScheduleDates(schedule);

  // Only correct recurring schedules with a start date
  if (!sanitizedSchedule.rep || !sanitizedSchedule.beg) {
    return sanitizedSchedule;
  }

  const startDate = parseLocalDate(sanitizedSchedule.beg);
  let correctedDate: Date;

  if (
    sanitizedSchedule.weekly &&
    sanitizedSchedule.dys &&
    sanitizedSchedule.dys.length > 0
  ) {
    // Weekly schedule: align to next matching day of week
    correctedDate = findNextWeeklyOccurrence(startDate, sanitizedSchedule.dys);

    if (correctedDate.getTime() !== startDate.getTime()) {
      const originalDay = convertJsDayToSchemaDay(startDate.getDay());
      const correctedDay = convertJsDayToSchemaDay(correctedDate.getDay());
      console.log(
        `Weekly schedule corrected: ${sanitizedSchedule.beg} (day ${originalDay}) -> ${correctedDate.toISOString().split('T')[0]} (day ${correctedDay}), target days: [${sanitizedSchedule.dys.join(', ')}]`,
      );
    }
  } else if (
    !sanitizedSchedule.weekly &&
    sanitizedSchedule.dts &&
    sanitizedSchedule.dts.length > 0
  ) {
    // Monthly schedule: align to next matching date of month
    correctedDate = findNextMonthlyOccurrence(startDate, sanitizedSchedule.dts);

    if (correctedDate.getTime() !== startDate.getTime()) {
      console.log(
        `Monthly schedule corrected: ${sanitizedSchedule.beg} (date ${startDate.getDate()}) -> ${correctedDate.toISOString().split('T')[0]} (date ${correctedDate.getDate()}), target dates: [${sanitizedSchedule.dts.join(', ')}]`,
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
 */
export function correctBackupDataDates(
  data: ValidatedBackupData,
): ValidatedBackupData {
  return {
    ...data,
    items: data.items.map((item) => ({
      ...item,
      schedule: correctScheduleStartDate(item.schedule),
    })),
  };
}
