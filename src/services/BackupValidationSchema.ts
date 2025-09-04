import { z } from 'zod';

/**
 * Comprehensive Zod schema for validating backup JSON data
 * Ensures all imported data conforms to expected structure and constraints
 */

// Color validation - hex color or empty string
const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$|^$/, 'Invalid hex color format').optional();

// Icon name validation - should match available icons
const iconNameSchema = z.string().optional();

// Currency code validation - 3 letter ISO code
const currencySchema = z.string().regex(/^[A-Z]{3}$/, 'Currency must be 3-letter ISO code');

// Date string validation - ISO format
const dateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d{3})?Z)?$/, 'Invalid date format');

// Sort order validation - positive integer
const sortOrderSchema = z.number().int().min(0).max(999999);

// Name validation - non-empty string with reasonable length
const nameSchema = z.string().min(1, 'Name cannot be empty').max(100, 'Name too long');

// Description validation - optional string with max length
const descriptionSchema = z.string().max(500, 'Description too long').optional();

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
  des: z.string().max(500).default(''),
  bal: z.number().optional(), // Balance can be negative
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
 */
const backupScheduleSchema = z.object({
  amt: z.number()
    .refine(val => val !== 0, 'Amount cannot be zero'),
  
  // Repeat configuration
  rep: z.boolean().optional(),
  weekly: z.boolean().optional(),
  
  // Frequency (every N weeks/months)
  evy: z.number().int().min(1).max(365).optional(),
  
  // One-time date (ISO string format for JSON)
  on: dateStringSchema.optional(),
  
  // Monthly dates (1-31)
  dts: z.array(z.number().int().min(1).max(31)).optional(),
  
  // Date range
  beg: dateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
  end: dateStringSchema.optional(),
  
  // Weekly days (1=Sunday, 7=Saturday)
  dys: z.array(z.number().int().min(1).max(7)).optional()
}).strict()
  .refine(data => {
    // Validation: If hasEnd is true, end date must be provided
    if (data.hasEnd && !data.end) {
      return false;
    }
    return true;
  }, 'End date required when hasEnd is true')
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
  }, 'Non-repeating schedule must have an "on" date');

/**
 * Item schema - income/expense items
 */
const backupItemSchema = z.object({
  nm: nameSchema,
  des: descriptionSchema,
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
  version: z.string().regex(/^\d+\.\d+\.\d+$/, 'Version must be in format X.Y.Z'),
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
    }, 'Invalid parent category reference'),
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