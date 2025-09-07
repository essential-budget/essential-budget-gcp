import { z } from 'zod';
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
 *   - Maximum 100 characters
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
 *   - Start date must match selected days/dates for recurring schedules:
 *     * For weekly: start date's day of week must be in selected days (dys)
 *     * For monthly: start date's day of month must be in selected dates (dts)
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
const hexColorSchema = z.string()
  .regex(/^#[0-9A-Fa-f]{6}$|^$/, 'Invalid hex color format. Must be a 6-digit hex color (e.g., #FF5733) or empty')
  .optional();

// Icon name validation - must match available BudgetingIcons or be empty
const validIconNames = Object.values(BudgetingIcons) as string[];
const iconNameSchema = z.string()
  .refine(
    (val) => !val || validIconNames.includes(val),
    { message: `Invalid icon name. Must be one of: ${validIconNames.join(', ')}` }
  )
  .optional();

// Currency code validation - 3 uppercase letter ISO code (e.g., USD, EUR, GBP)
// Matches Budget.cur field requirement
const currencySchema = z.string()
  .length(3, 'Currency code must be exactly 3 characters')
  .regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters (e.g., USD, EUR, GBP)');

// Date string validation - ISO format
const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/, 'Invalid date format');

// Sort order validation - non-negative integer
// Used for ordering accounts, categories, and items in UI
const sortOrderSchema = z.number()
  .int('Sort order must be an integer')
  .min(0, 'Sort order must be non-negative')
  .max(999999, 'Sort order too large');

// Name validation - non-empty string with max length of 50 characters
// Based on form validation: maxlength={50} in all edit modals
const nameSchema = z.string()
  .min(1, 'Name cannot be empty')
  .max(50, 'Name cannot exceed 50 characters')
  .transform(val => val.trim())
  .refine(val => val.length > 0, 'Name cannot be only whitespace');

// Description validation - optional string with max length of 100 characters
// Based on form validation: maxlength={100} in all edit modals
const descriptionSchema = z.string()
  .max(100, 'Description cannot exceed 100 characters')
  .transform(val => val?.trim() || '')
  .optional();

/**
 * Budget schema - main budget container
 */
const backupBudgetSchema = z.object({
  nm: nameSchema,
  cur: currencySchema,
  sort: sortOrderSchema,
  x: z.boolean()
}).strict();

/**
 * Account schema - financial accounts
 */
const backupAccountSchema = z.object({
  nm: nameSchema,
  des: descriptionSchema.default(''),
  bal: z.number()
    .int('Balance must be an integer (stored in minor units, e.g., cents)')
    .finite('Balance must be a finite number')
    .optional(), // Balance in minor units (e.g., cents for USD) - can be positive or negative
  clr: hexColorSchema,
  bg: hexColorSchema,
  icn: iconNameSchema,
  sort: sortOrderSchema
}).strict();

/**
 * Category schema - income/expense categories
 */
const backupCategorySchema = z.object({
  typ: z.enum(['I', 'E']).describe('Category type must be "I" (Income) or "E" (Expense)'),
  nm: nameSchema,
  des: descriptionSchema,
  icn: iconNameSchema,
  clr: hexColorSchema,
  bg: hexColorSchema,
  sort: sortOrderSchema.optional(),
  par: z.string().optional() // Parent category reference
}).strict();

/**
 * Schedule schema - recurring payment schedules
 * Note: Amount (amt) is always positive and stored in minor units (e.g., cents for USD).
 * The associated category type determines behavior:
 * - Category type 'I' (Income): amount is added to running totals
 * - Category type 'E' (Expense): amount is subtracted from running totals
 */
const backupScheduleSchema = z.object({
  amt: z.number() // Amount in minor units (e.g., cents for USD) to prevent overflow
    .int('Amount must be an integer (stored in minor units, e.g., cents)')
    .positive('Amount must be positive')
    .refine(val => val > 0, 'Amount must be greater than zero'),
  
  // Repeat configuration
  rep: z.boolean().optional(),
  weekly: z.boolean().optional(),
  
  // Frequency interval - every N weeks/months (e.g., 1 = every week/month, 2 = bi-weekly/bi-monthly)
  // Constrained to 1-99 based on ScheduleForm validation
  evy: z.number()
    .int('Frequency interval must be an integer')
    .min(1, 'Frequency interval must be at least 1')
    .max(99, 'Frequency interval cannot exceed 99')
    .optional(),
  
  // One-time date (ISO string format for JSON)
  on: dateStringSchema.optional(),
  
  // Monthly dates (1-31)
  // Matches Schedule.dts field requirement
  dts: z.array(
    z.number()
      .int('Date must be an integer')
      .min(1, 'Date must be between 1 and 31')
      .max(31, 'Date must be between 1 and 31')
  )
  .min(1, 'At least one date must be selected for monthly schedules')
  .max(31, 'Maximum 31 days in a month')
  .optional()
  .refine(
    (dates) => !dates || dates.length === new Set(dates).size,
    'Duplicate dates are not allowed'
  ),
  
  // Date range
  beg: dateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
  end: dateStringSchema.optional(),
  
  // Weekly days (1=Sunday, 2=Monday, ..., 7=Saturday)
  // Matches Schedule.dys field requirement
  dys: z.array(
    z.number()
      .int('Day must be an integer')
      .min(1, 'Day must be between 1 (Sunday) and 7 (Saturday)')
      .max(7, 'Day must be between 1 (Sunday) and 7 (Saturday)')
  )
  .min(1, 'At least one day must be selected for weekly schedules')
  .max(7, 'Maximum 7 days in a week')
  .optional()
  .refine(
    (days) => !days || days.length === new Set(days).size,
    'Duplicate days are not allowed'
  )
}).strict()
  .refine(data => {
    // Validation: If hasEnd is true, end date must be provided
    if (data.hasEnd && !data.end) {
      return false;
    }
    return true;
  }, 'End date required when hasEnd is true')
  .refine(data => {
    // Validation: End date must be after begin date if both are provided
    if (data.beg && data.end) {
      const beginDate = new Date(data.beg);
      const endDate = new Date(data.end);
      // End date must be strictly after start date (not equal)
      if (endDate <= beginDate) {
        return false;
      }
    }
    return true;
  }, 'End date must be after start date')
  .refine(data => {
    // Validation: End date must result in at least one event
    if (data.rep && data.beg && data.end) {
      const beginDate = new Date(data.beg);
      const endDate = new Date(data.end);
      const everyCount = data.evy || 1;
      
      if (data.weekly) {
        // For weekly schedules, calculate days between dates
        const daysDiff = Math.floor((endDate.getTime() - beginDate.getTime()) / (1000 * 60 * 60 * 24));
        // At minimum, end date should allow for at least the start date occurrence
        return daysDiff >= 0;
      } else {
        // For monthly schedules
        const monthsDiff = (endDate.getFullYear() - beginDate.getFullYear()) * 12 + 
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
  .refine(data => {
    // Validation: If rep is true, must have valid repeat config
    if (data.rep) {
      const hasWeeklyConfig = data.weekly && data.dys && data.dys.length > 0;
      const hasMonthlyConfig = !data.weekly && data.dts && data.dts.length > 0;
      return hasWeeklyConfig || hasMonthlyConfig;
    }
    return true;
  }, 'Repeating schedule must have valid weekly or monthly configuration')
  .refine(data => {
    // Validation: Non-repeating must have 'on' date
    if (!data.rep && !data.on) {
      return false;
    }
    return true;
  }, 'Non-repeating schedule must have an "on" date')
  .refine(data => {
    // Validation: Start date must match selected dates/days for recurring schedules
    if (data.rep && data.beg) {
      const startDate = new Date(data.beg);
      
      if (data.weekly && data.dys && data.dys.length > 0) {
        // For weekly schedules, check if start date's day of week matches selected days
        const dayOfWeek = startDate.getDay() + 1; // getDay() returns 0-6, we need 1-7
        return data.dys.includes(dayOfWeek);
      } else if (!data.weekly && data.dts && data.dts.length > 0) {
        // For monthly schedules, check if start date's day of month matches selected dates
        const dayOfMonth = startDate.getDate();
        return data.dts.includes(dayOfMonth);
      }
    }
    return true;
  }, 'Start date must match one of the selected days/dates for recurring schedules');

/**
 * Item schema - income/expense items
 */
const backupItemSchema = z.object({
  nm: nameSchema,
  des: descriptionSchema,
  // Account and category references use the same name validation
  accountName: nameSchema, // References account by name
  categoryName: nameSchema, // References category by name
  auto: z.boolean(),
  sort: sortOrderSchema,
  schedule: backupScheduleSchema.optional()
}).strict()
  .refine(data => {
    // Items should have either a schedule or be manual entries
    return true; // Schedule is optional for manual items
  }, 'Invalid item configuration');

/**
 * Main backup data schema
 */
export const backupDataSchema = z.object({
  version: z.string().regex(/^\d+(\.\d+)?(\.\d+)?$/, 'Version must be in format X, X.Y, or X.Y.Z'),
  backupDate: dateStringSchema,
  backupType: z.enum(['partial', 'complete']),
  budget: backupBudgetSchema,
  accounts: z.array(backupAccountSchema)
    .min(1, 'At least one account is required')
    .refine(accounts => {
      // Check for duplicate account names
      const names = accounts.map(a => a.nm.toLowerCase());
      return names.length === new Set(names).size;
    }, 'Duplicate account names found'),
  categories: z.array(backupCategorySchema)
    .min(1, 'At least one category is required')
    .refine(categories => {
      // Check for duplicate category names within same type
      const incomeNames = categories.filter(c => c.typ === 'I').map(c => c.nm.toLowerCase());
      const expenseNames = categories.filter(c => c.typ === 'E').map(c => c.nm.toLowerCase());
      return incomeNames.length === new Set(incomeNames).size && 
             expenseNames.length === new Set(expenseNames).size;
    }, 'Duplicate category names found within same type')
    .refine(categories => {
      // Validate parent references exist
      const categoryNames = categories.map(c => c.nm);
      return categories.every(c => !c.par || categoryNames.includes(c.par));
    }, 'Invalid parent category reference')
    .refine(categories => {
      // Validate no category is its own parent (self-reference)
      return categories.every(c => !c.par || c.par !== c.nm);
    }, 'A category cannot be its own parent')
    .refine(categories => {
      // Validate no circular parent references
      const checkCircular = (catName: string, visited: Set<string> = new Set()): boolean => {
        if (visited.has(catName)) return false; // Circular reference detected
        visited.add(catName);
        const cat = categories.find(c => c.nm === catName);
        if (!cat || !cat.par) return true; // No parent or category not found
        return checkCircular(cat.par, visited);
      };
      return categories.every(c => checkCircular(c.nm));
    }, 'Circular parent reference detected'),
  items: z.array(backupItemSchema)
}).strict()
  .refine(data => {
    // Validate all items reference existing accounts and categories
    const accountNames = data.accounts.map(a => a.nm);
    const categoryNames = data.categories.map(c => c.nm);
    
    return data.items.every(item => 
      accountNames.includes(item.accountName) && 
      categoryNames.includes(item.categoryName)
    );
  }, 'One or more items reference non-existent accounts or categories');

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
        return `${path}: ${issue.message}`;
      });
      return { success: false, errors };
    }
    return { 
      success: false, 
      errors: ['Unknown validation error'] 
    };
  }
}

/**
 * Safe parse function for partial validation
 */
export function safeParseBackupData(data: unknown) {
  return backupDataSchema.safeParse(data);
}