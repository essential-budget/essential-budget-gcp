/**
 * This file exports the BackupValidationSchema as a string for use in AI prompts.
 * IMPORTANT: This file must be kept in sync with BackupValidationSchema.ts
 * Any changes to the schema should be reflected here.
 */

export const BACKUP_VALIDATION_SCHEMA_STRING = `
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
const hexColorSchema = z.string()
  .regex(/^#[0-9A-Fa-f]{6}$|^$/, 'Invalid hex color format. Must be a 6-digit hex color (e.g., #FF5733) or empty')
  .optional();

// Icon name validation - must match available BudgetingIcons or be empty
const validIconNames = Object.values(BudgetingIcons) as string[];
const iconNameSchema = z.string()
  .refine(
    (val) => !val || validIconNames.includes(val),
    { message: \`Invalid icon name. Must be one of: \${validIconNames.join(', ')}\` }
  )
  .optional();

// Currency code validation - 3 uppercase letter ISO code (e.g., USD, EUR, GBP)
// Matches Budget.cur field requirement
const currencySchema = z.string()
  .length(3, 'Currency code must be exactly 3 characters')
  .regex(/^[A-Z]{3}$/, 'Currency must be 3 uppercase letters (e.g., USD, EUR, GBP)');

// Date string validation - ISO format
const dateStringSchema = z.string().regex(/^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3})?Z)?$/, 'Invalid date format');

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
  // Note: Start date validation relaxed to allow AI-generated budgets
  // The restore process will auto-correct mismatched dates

/**
 * Item schema - income/expense items
 */
const backupItemSchema = z.object({
  nm: nameSchema,
  des: descriptionSchema,
  // Bank statement name for matching transactions (e.g., "GROCERY STORE #123", "UTILITY COMPANY", "PAYROLL DEPOSIT")
  bnk: z.string().optional(),
  // Account and category references use the same name validation
  accountName: nameSchema, // References account by name
  categoryName: nameSchema, // References category by name
  auto: z.boolean(),
  sort: sortOrderSchema,
  schedule: backupScheduleSchema // Schedule is required for all items
}).strict();

/**
 * Main backup data schema
 */
export const backupDataSchema = z.object({
  version: z.string().regex(/^\\d+(\\. \\d+)?(\\. \\d+)?$/, 'Version must be in format X, X.Y, or X.Y.Z'),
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
    const accountNames = new Set(data.accounts.map(a => a.nm));
    const categoryNames = new Set(data.categories.map(c => c.nm));
    
    const invalidItems = data.items.filter(item => 
      !accountNames.has(item.accountName) || 
      !categoryNames.has(item.categoryName)
    );
    
    if (invalidItems.length > 0) {
      console.error('Invalid item references found:');
      invalidItems.forEach(item => {
        if (!accountNames.has(item.accountName)) {
          console.error(\`  Item "\${item.nm}": account "\${item.accountName}" not found\`);
        }
        if (!categoryNames.has(item.categoryName)) {
          console.error(\`  Item "\${item.nm}": category "\${item.categoryName}" not found\`);
        }
      });
      console.error('Available accounts:', Array.from(accountNames));
      console.error('Available categories:', Array.from(categoryNames));
    }
    
    return invalidItems.length === 0;
  }, 'One or more items reference non-existent accounts or categories. Check console for details.');
`;

/**
 * Additional instructions for AI to understand the schema
 */
export const AI_BUDGET_CREATION_INSTRUCTIONS = `
IMPORTANT: Items in the backup can include optional "bnk" field to store the original bank statement text for future matching.
The "des" field is for GENERIC user-friendly descriptions (NO BRAND NAMES), while "bnk" is for bank statement matching.
Examples:
- nm: "Phone Bill", des: "Mobile phone service", bnk: "[phone company name from statement]"
- nm: "Internet", des: "Internet service", bnk: "[internet provider from statement]"
- nm: "Credit Card", des: "Credit card payment", bnk: "[card issuer from statement]"

DATE HANDLING NOTE:
For recurring schedules, try to match start dates with selected days/dates when possible:
- Weekly schedules: If dys=[5] (Thursday), start date should ideally be a Thursday
- Monthly schedules: If dts=[1,15], start date should ideally be the 1st or 15th
- If dates don't match exactly, they will be automatically corrected during import
- Reference: Monday=2, Tuesday=3, Wednesday=4, Thursday=5, Friday=6, Saturday=7, Sunday=1

When creating a budget from transactions:
1. ALL amounts must be in minor units (cents for USD) - multiply dollar amounts by 100
2. ALL items MUST have a schedule object with recurring schedules (rep=true)
3. CREATE A HIERARCHICAL CATEGORY STRUCTURE:
   - Top-level categories should NOT have a "par" field
   - Subcategories MUST have "par" field set to their parent category name
   - Example: {"typ":"E","nm":"Groceries","par":"Food"} where "Food" is the parent
   - Items should typically reference subcategories, not top-level categories
4. Set "auto": true for subscriptions and automated payments
5. IMPORTANT - This budget is for FUTURE planning:
   - IGNORE one-time past purchases (they already happened)
   - ONLY create items with recurring schedules (rep=true)
   - Focus on detecting patterns that will continue in the future
6. Combine common recurring expenses:
   - GROCERIES: Combine all grocery/food shopping into ONE weekly item (average the amounts)
   - GAS/FUEL: Combine all gas station purchases into ONE weekly or biweekly item
   - RESTAURANTS/DINING: Combine dining out into ONE weekly budget item
   - SHOPPING: Combine general shopping into ONE monthly budget
7. For all items, set appropriate recurring schedules:
   - Weekly: set rep=true, weekly=true, use dys array [1-7] where 1=Sunday
   - Biweekly: set rep=true, weekly=true, evy=2, use dys array
   - Monthly: set rep=true, weekly=false, use dts array [1-31] for day of month
   - Yearly: set rep=true, weekly=false, evy=12, use dts array
8. NO ONE-TIME SCHEDULES - The budget is for planning future expenses, not tracking past purchases

The AI must return a complete JSON object that validates against the backupDataSchema.

VALID ICON NAMES (optional for accounts and categories):
Armchair, Baby, Badge, BedDouble, Beer, Bike, Binary, BookOpen, Bot, Briefcase, Building, Building2, Bus, Cake, Calendar, Car, CarTaxiFront, Cat, ChartBar, CircleParking, CirclePlay, Coffee, CreditCard, Diamond, Dog, DollarSign, Droplet, Dumbbell, Eye, FileCheck, FileText, Film, Fish, Flower2, FolderKanban, Fuel, Gamepad2, Gift, GraduationCap, GripHorizontal, Handshake, Heart, House, Key, Landmark, Lock, Luggage, Monitor, Music, PartyPopper, PawPrint, PenTool, Phone, PiggyBank, Pill, Pizza, Plane, Rabbit, Receipt, Scissors, Shield, ShieldCheck, Shirt, ShoppingCart, Smile, Sparkles, SprayCan, Squirrel, Stethoscope, Target, Tent, TrainFront, Trash2, Trees, TrendingUp, Trophy, Turtle, Tv, Umbrella, Users, UtensilsCrossed, Vault, Wallet, Wifi, Wrench, Zap

VALID COLORS (optional for accounts and categories - use hex values for clr and bg fields):
Red shades: #FF0000 (red), #8B0000 (darkred), #B22222 (firebrick), #DC143C (crimson), #CD5C5C (indianred), #E9967A (darksalmon), #F08080 (lightcoral), #FA8072 (salmon), #FFA07A (lightsalmon)
Blue shades: #0000FF (blue), #000080 (navy), #00008B (darkblue), #0000CD (mediumblue), #4169E1 (royalblue), #4682B4 (steelblue), #1E90FF (dodgerblue), #00BFFF (deepskyblue), #87CEEB (lightskyblue), #ADD8E6 (lightblue)
Green shades: #008000 (green), #006400 (darkgreen), #228B22 (forestgreen), #2E8B57 (seagreen), #3CB371 (mediumseagreen), #32CD32 (limegreen), #00FF7F (springgreen), #90EE90 (lightgreen), #98FB98 (palegreen)
Purple shades: #800080 (purple), #4B0082 (indigo), #8B008B (darkmagenta), #9932CC (darkorchid), #9370DB (mediumpurple), #BA55D3 (mediumorchid), #DA70D6 (orchid), #EE82EE (violet), #DDA0DD (plum), #E6E6FA (lavender)
Orange shades: #FFA500 (orange), #FF4500 (orangered), #FF6347 (tomato), #FF7F50 (coral), #FF8C00 (darkorange), #FFD700 (gold), #FFDAB9 (peachpuff), #FFDEAD (navajowhite), #FFE4B5 (moccasin)
Yellow shades: #FFFF00 (yellow), #BDB76B (darkkhaki), #F0E68C (khaki), #EEE8AA (palegoldenrod), #FAFAD2 (lightgoldenrodyellow), #FFFACD (lemonchiffon), #FFFFE0 (lightyellow), #FFEFD5 (papayawhip)
Gray shades: #808080 (gray), #000000 (black), #2F4F4F (darkslategray), #696969 (dimgray), #708090 (slategray), #778899 (lightslategray), #A9A9A9 (darkgray), #C0C0C0 (silver), #D3D3D3 (lightgray), #DCDCDC (gainsboro), #F5F5F5 (whitesmoke), #FFFFFF (white)
Brown shades: #A52A2A (brown), #800000 (maroon), #8B4513 (saddlebrown), #A0522D (sienna), #D2691E (chocolate), #CD853F (peru), #BC8F8F (rosybrown), #F4A460 (sandybrown), #DEB887 (burlywood), #D2B48C (tan)
Teal shades: #008080 (teal), #008B8B (darkcyan), #20B2AA (lightseagreen), #5F9EA0 (cadetblue), #00CED1 (darkturquoise), #48D1CC (mediumturquoise), #40E0D0 (turquoise), #7FFFD4 (aquamarine), #AFEEEE (paleturquoise)

Note: Colors must be 6-digit hex values (e.g., #FF5733) or empty string for the clr and bg fields.
`;