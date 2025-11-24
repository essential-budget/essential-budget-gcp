/**
 * Prompt Generation Service
 *
 * Centralizes all AI prompt generation logic for different modes and use cases.
 * This follows the Single Responsibility Principle and makes prompts easily
 * testable and maintainable.
 *
 * Shared library version - used by both mobile UI (for user-provided AI) and backend (for API AI calls)
 */

export type ColorTheme =
  | 'vibrant'
  | 'pastel'
  | 'dark'
  | 'earth'
  | 'ocean'
  | 'sunset';

interface ColorThemeConfig {
  name: string;
  description: string;
  examples: Array<{
    text: string;
    background: string;
    description: string;
  }>;
  incomeColors?: Array<{
    text: string;
    background: string;
    description: string;
  }>;
}

export const COLOR_THEMES: Record<ColorTheme, ColorThemeConfig> = {
  vibrant: {
    name: 'Vibrant',
    description: 'Bright, high-contrast complementary colors',
    examples: [
      { text: '#FFFFFF', background: '#0066FF', description: 'White on Blue' },
      {
        text: '#FFFFFF',
        background: '#8800FF',
        description: 'White on Purple',
      },
      { text: '#000000', background: '#FFD700', description: 'Black on Gold' },
      { text: '#FFFFFF', background: '#FF0044', description: 'White on Red' },
      {
        text: '#FFFFFF',
        background: '#4B0082',
        description: 'White on Indigo',
      },
      {
        text: '#FFFFFF',
        background: '#FF6600',
        description: 'White on Orange',
      },
      {
        text: '#000000',
        background: '#FFFF00',
        description: 'Black on Yellow',
      },
      {
        text: '#FFFFFF',
        background: '#FF00AA',
        description: 'White on Magenta',
      },
      {
        text: '#FFFFFF',
        background: '#6600CC',
        description: 'White on Violet',
      },
      {
        text: '#FFFFFF',
        background: '#FF1493',
        description: 'White on Deep Pink',
      },
      { text: '#000000', background: '#FFB300', description: 'Black on Amber' },
      {
        text: '#FFFFFF',
        background: '#1E90FF',
        description: 'White on Dodger Blue',
      },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#00AA00', description: 'White on Green' },
      { text: '#000000', background: '#00FF00', description: 'Black on Lime' },
      {
        text: '#FFFFFF',
        background: '#228B22',
        description: 'White on Forest Green',
      },
      {
        text: '#000000',
        background: '#32CD32',
        description: 'Black on Lime Green',
      },
    ],
  },
  pastel: {
    name: 'Pastel',
    description: 'Soft colors with strong contrast',
    examples: [
      {
        text: '#2C3E50',
        background: '#FFE5E5',
        description: 'Dark on Soft Pink',
      },
      {
        text: '#1B4F72',
        background: '#E5F4FF',
        description: 'Navy on Soft Blue',
      },
      {
        text: '#7D3C98',
        background: '#F4E5FF',
        description: 'Purple on Lavender',
      },
      { text: '#B85450', background: '#FFF5E5', description: 'Rust on Cream' },
      { text: '#8B4513', background: '#FFE5CC', description: 'Brown on Peach' },
      { text: '#6C5B7B', background: '#FFE8F7', description: 'Plum on Pink' },
      {
        text: '#355C7D',
        background: '#FFF8DC',
        description: 'Blue on Cornsilk',
      },
      { text: '#8B4513', background: '#E5F2FF', description: 'Brown on Sky' },
      {
        text: '#FF6B6B',
        background: '#FFF0F5',
        description: 'Coral on Lavender Blush',
      },
      {
        text: '#4169E1',
        background: '#F0F8FF',
        description: 'Royal Blue on Alice Blue',
      },
    ],
    incomeColors: [
      { text: '#145A32', background: '#E8F8E8', description: 'Forest on Mint' },
      {
        text: '#2F4F4F',
        background: '#F0FFF0',
        description: 'Slate on Honeydew',
      },
      {
        text: '#006400',
        background: '#E0FFE0',
        description: 'Dark Green on Light Green',
      },
      {
        text: '#228B22',
        background: '#F5FFFA',
        description: 'Forest on Mint Cream',
      },
    ],
  },
  dark: {
    name: 'Dark',
    description: 'Deep, rich colors with light text',
    examples: [
      {
        text: '#FFFFFF',
        background: '#1A1A2E',
        description: 'White on Dark Blue',
      },
      { text: '#FFFFFF', background: '#16213E', description: 'White on Navy' },
      {
        text: '#FFD700',
        background: '#0F3460',
        description: 'Gold on Deep Blue',
      },
      { text: '#FF6B6B', background: '#1E1E1E', description: 'Coral on Black' },
      {
        text: '#FFE66D',
        background: '#4A0080',
        description: 'Yellow on Purple',
      },
      {
        text: '#9370DB',
        background: '#292929',
        description: 'Purple on Dark Gray',
      },
      { text: '#FF8C94', background: '#3E3E3E', description: 'Pink on Gray' },
      { text: '#FFA502', background: '#2F2F2F', description: 'Orange on Dark' },
      {
        text: '#87CEEB',
        background: '#1C1C1C',
        description: 'Sky Blue on Black',
      },
      {
        text: '#FF69B4',
        background: '#2B2B2B',
        description: 'Hot Pink on Dark',
      },
    ],
    incomeColors: [
      {
        text: '#00FF88',
        background: '#1A3A1A',
        description: 'Mint on Dark Green',
      },
      {
        text: '#90EE90',
        background: '#0D2818',
        description: 'Light Green on Dark Green',
      },
      { text: '#00FF00', background: '#1C3A1C', description: 'Lime on Forest' },
      {
        text: '#32CD32',
        background: '#0A1F0A',
        description: 'Lime Green on Deep Green',
      },
    ],
  },
  earth: {
    name: 'Earthy',
    description: 'Natural colors with strong contrast',
    examples: [
      {
        text: '#FFFFFF',
        background: '#8B4513',
        description: 'White on Saddle Brown',
      },
      {
        text: '#000000',
        background: '#DEB887',
        description: 'Black on Burlywood',
      },
      {
        text: '#FFFFFF',
        background: '#A0522D',
        description: 'White on Sienna',
      },
      { text: '#000000', background: '#F4A460', description: 'Black on Sandy' },
      { text: '#FFFFFF', background: '#704214', description: 'White on Sepia' },
      { text: '#000000', background: '#D2B48C', description: 'Black on Tan' },
      {
        text: '#FFFFFF',
        background: '#8B7355',
        description: 'White on Wheat Brown',
      },
      { text: '#FFFFFF', background: '#6B4423', description: 'White on Umber' },
      {
        text: '#000000',
        background: '#FFDEAD',
        description: 'Black on Navajo',
      },
      { text: '#FFFFFF', background: '#CD853F', description: 'White on Peru' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#556B2F', description: 'White on Olive' },
      {
        text: '#FFFFFF',
        background: '#6B8E23',
        description: 'White on Olive Drab',
      },
      {
        text: '#000000',
        background: '#9ACD32',
        description: 'Black on Yellow Green',
      },
      {
        text: '#FFFFFF',
        background: '#228B22',
        description: 'White on Forest Green',
      },
    ],
  },
  ocean: {
    name: 'Ocean',
    description: 'Marine colors with high contrast',
    examples: [
      {
        text: '#FFFFFF',
        background: '#006994',
        description: 'White on Ocean Blue',
      },
      {
        text: '#FFFFFF',
        background: '#0077BE',
        description: 'White on Sea Blue',
      },
      {
        text: '#000000',
        background: '#87CEEB',
        description: 'Black on Sky Blue',
      },
      {
        text: '#FFFFFF',
        background: '#4682B4',
        description: 'White on Steel Blue',
      },
      {
        text: '#000000',
        background: '#B0C4DE',
        description: 'Black on Light Steel Blue',
      },
      {
        text: '#FFFFFF',
        background: '#4169E1',
        description: 'White on Royal Blue',
      },
      {
        text: '#000000',
        background: '#ADD8E6',
        description: 'Black on Light Blue',
      },
      {
        text: '#FFFFFF',
        background: '#000080',
        description: 'White on Navy Blue',
      },
      {
        text: '#FFFFFF',
        background: '#191970',
        description: 'White on Midnight Blue',
      },
      {
        text: '#FFFFFF',
        background: '#483D8B',
        description: 'White on Dark Slate Blue',
      },
    ],
    incomeColors: [
      {
        text: '#FFFFFF',
        background: '#2E8B57',
        description: 'White on Sea Green',
      },
      {
        text: '#FFFFFF',
        background: '#3CB371',
        description: 'White on Medium Sea Green',
      },
      {
        text: '#000000',
        background: '#20B2AA',
        description: 'Black on Light Sea Green',
      },
      {
        text: '#FFFFFF',
        background: '#006400',
        description: 'White on Dark Green',
      },
    ],
  },
  sunset: {
    name: 'Sunset',
    description: 'Warm sunset colors with high contrast',
    examples: [
      {
        text: '#FFFFFF',
        background: '#FF6B35',
        description: 'White on Sunset Orange',
      },
      {
        text: '#000000',
        background: '#FFD23F',
        description: 'Black on Golden',
      },
      {
        text: '#FFFFFF',
        background: '#F77F00',
        description: 'White on Tangerine',
      },
      {
        text: '#FFFFFF',
        background: '#D62828',
        description: 'White on Crimson',
      },
      { text: '#000000', background: '#FCBF49', description: 'Black on Honey' },
      { text: '#FFFFFF', background: '#F48C06', description: 'White on Amber' },
      { text: '#FFFFFF', background: '#E63946', description: 'White on Red' },
      { text: '#000000', background: '#FFB700', description: 'Black on Gold' },
      {
        text: '#FFFFFF',
        background: '#FB5607',
        description: 'White on Orange Red',
      },
      {
        text: '#FFFFFF',
        background: '#8B008B',
        description: 'White on Dark Magenta',
      },
    ],
    incomeColors: [
      {
        text: '#FFFFFF',
        background: '#228B22',
        description: 'White on Forest Green',
      },
      {
        text: '#000000',
        background: '#90EE90',
        description: 'Black on Light Green',
      },
      { text: '#FFFFFF', background: '#008000', description: 'White on Green' },
      {
        text: '#000000',
        background: '#ADFF2F',
        description: 'Black on Green Yellow',
      },
    ],
  },
};

export interface FileSection {
  accountName: string;
  content: string;
}

export interface PlannerFileSection extends FileSection {
  accountId?: string;
  scheduledItems: any[];
}

function getColorThemeInstructions(theme: ColorTheme = 'vibrant'): string {
  const themeConfig = COLOR_THEMES[theme];

  const incomeColors = themeConfig.incomeColors || [];
  const expenseColors = themeConfig.examples;

  const incomeExamples = incomeColors
    .map(
      (ex) =>
        `  * ${ex.description}: text ${ex.text} with background ${ex.background}`,
    )
    .join('\n');

  const expenseExamples = expenseColors
    .map(
      (ex) =>
        `  * ${ex.description}: text ${ex.text} with background ${ex.background}`,
    )
    .join('\n');

  return `CATEGORY COLOR THEME: ${themeConfig.name}
- ${themeConfig.description}

FOR INCOME CATEGORIES (typ="I"):
- MUST use GREEN colors exclusively:
${incomeExamples}
- All income categories and subcategories MUST use green shades

FOR EXPENSE CATEGORIES (typ="E"):
- ABSOLUTELY NO GREEN COLORS - this includes:
  * No green, lime, mint, forest, olive, sage, emerald, jade, teal-green
  * No hex codes with high green channel (#00FF00, #90EE90, #228B22, etc.)
  * If unsure if a color is greenish, DO NOT USE IT
- Use these non-green colors instead:
${expenseExamples}
- IMPORTANT: Use a DIFFERENT color combination for EACH expense category
- Rotate through all available non-green colors - DO NOT reuse combinations

FOR TRANSFER CATEGORIES (typ="T"):
- Transfer categories represent internal money movements between accounts
- Use blue/purple shades to distinguish from Income (green) and Expenses (other colors)
- Recommended colors: #0066FF (blue), #8800FF (purple), #4B0082 (indigo), #1E90FF (dodger blue)
- Examples: "Transfer to Savings", "Account Transfer", "Move to Checking"
- Transfer categories can have parent categories just like Income and Expense categories
- Use cases:
  * Moving money from checking to savings account
  * Transferring between investment accounts
  * Cash deposits to bank account
  * Rebalancing between accounts

GENERAL RULES:
- Ensure high contrast between text (clr) and background (bg)
- Each category must have a unique color combination
- Income = Green colors only
- Expenses = Any color EXCEPT green
- Transfers = Blue/purple shades recommended (but not required)`;
}

function getBackupSchemaPrompt(): string {
  return `# Budget Backup JSON Schema - Recurring Transactions Only
# This schema is for capturing RECURRING transactions from bank/financial data
# DO NOT include one-time purchases or irregular transactions

root_object:
  required_fields:
    - backupDate: string # ISO 8601 format with or without time (e.g., "2024-01-15" or "2024-01-15T10:30:00.000Z")
    - backupType: string # Must be EXACTLY "partial" or "complete" (case-sensitive)
    - budget: object # Budget metadata (see budget_object below)
    - accounts: array # Array of account objects - MINIMUM 1 required
    - categories: array # Array of category objects - MINIMUM 1 required
    - items: array # Array of item objects (can be empty)

  validation_rules:
    - NO additional fields allowed at root level (strict validation)
    - All field names are case-sensitive
    - accounts array must have at least 1 account
    - categories array must have at least 1 category
    - items array can be empty but must be present

budget_object:
  required_fields:
    - nm: string # Budget name (1-50 chars, trimmed, no whitespace-only)
    - cur: string # Currency code (EXACTLY 3 uppercase letters, e.g., "USD", "EUR")

  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - cur: Must match pattern ^[A-Z]{3}$ (exactly 3 uppercase letters)

account_object:
  required_fields:
    - nm: string # Account name (1-50 chars, trimmed, no whitespace-only)
    - des: string # Description (0-1000 chars, trimmed) - defaults to empty string if omitted
    - icn: string # REQUIRED - Icon name from valid_icons list (case-insensitive)
    - clr: string # REQUIRED - Text/foreground color as 6-digit hex (#RRGGBB)
    - bg: string # REQUIRED - Background color as 6-digit hex (#RRGGBB), complementary to clr

  optional_fields:
    - bal: number # Balance in CENTS (integer, can be negative, must be finite)

  forbidden_fields:
    - 🚨 NEVER include "sort" field - it is auto-generated by the system

  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimming
    - Account names must be unique (case-insensitive comparison)
    - bal: Must be integer (no decimals), finite number
    - icn: REQUIRED - Must be one icon name from valid_icons (case-insensitive)
      * Each account MUST have a UNIQUE icon (no duplicate icons across accounts)
      * Choose contextually relevant icons: Wallet, CreditCard, PiggyBank, Landmark, DollarSign, Vault
    - clr: REQUIRED - Must be 6-digit hex color (#RRGGBB format)
    - bg: REQUIRED - Must be 6-digit hex color (#RRGGBB format)
    - COLOR RULES for accounts:
      * clr and bg must be complementary colors with high contrast
      * Each account should have a unique color combination
      * Recommended account color combinations:
        - Blue text (#0066FF) with light blue background (#E5F4FF)
        - Green text (#228B22) with light green background (#E8F8E8)
        - Purple text (#8800FF) with light purple background (#F4E5FF)
        - Orange text (#FF6600) with light orange background (#FFE5CC)
        - Red text (#D62828) with light red background (#FFE5E5)

category_object:
  required_fields:
    - typ: string # Type - EXACTLY "I" for Income, "E" for Expense, or "T" for Transfer (case-sensitive)
    - nm: string # Category name (1-50 chars, trimmed, no whitespace-only)
    - icn: string # REQUIRED - must be from valid_icons list (case-insensitive)
    - clr: string # REQUIRED - Text/foreground color as 6-digit hex (#RRGGBB)
    - bg: string # REQUIRED - Background color as 6-digit hex (#RRGGBB), complementary to clr

  optional_fields:
    - des: string # Description (0-1000 chars, trimmed)
    - par: string # Parent category NAME (not ID) - must exist in same categories array
              # ⚠️ Transfer categories (typ="T") CANNOT have a parent - they must be top-level

  forbidden_fields:
    - 🚨 NEVER include "sort" field - it is auto-generated by the system

  validation_rules:
    - NO additional fields allowed (strict validation)
    - typ: Must be EXACTLY "I", "E", or "T" (case-sensitive, no other values)
    - Transfer categories (typ="T") MUST be top-level (par must be null/undefined)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimming
    - Category names must be unique within same type (case-insensitive)
    - icn: REQUIRED - Must be one icon name from valid_icons (case-insensitive, but no variations/abbreviations)
    - clr: REQUIRED - Must be 6-digit hex color (#RRGGBB format)
    - bg: REQUIRED - Must be 6-digit hex color (#RRGGBB format)
    - COLOR RULES:
      * clr and bg must be BRIGHT, HIGH-CONTRAST complementary colors
      * Use saturated, vibrant colors - NOT pastels or light tints
      * Examples of BRIGHT complementary pairs:
        - Blue text (#0066FF) with orange background (#FF6600)
        - Green text (#00AA00) with red background (#FF0044)
        - Purple text (#8800FF) with yellow background (#FFD700)
        - Cyan text (#00CCFF) with red-orange background (#FF3300)
        - Magenta text (#FF00AA) with green background (#00FF44)
    - Parent (par) if specified:
      * Must be the NAME of another category in the same array
      * Cannot be the category's own name (no self-reference)
      * Cannot create circular references
      * Must NOT be a Firebase ID or any other ID format
      * Case-sensitive exact match required
    - ALL categories (parent and subcategories) MUST have:
      * icn: Contextually relevant icon (e.g., "House" for Housing)
      * clr: Foreground/text color
      * bg: Background color (complementary to clr)

item_object:
  # IMPORTANT: Only include recurring transactions (bills, subscriptions, regular income)
  # GROUP similar transactions together (e.g., all grocery stores → "Weekly Groceries")
  # Identify patterns in transaction data - if it repeats, include it
  required_fields:
    - nm: string # Descriptive name like "Weekly Groceries", not store names (1-50 chars)
    - act: string # Account name - Must match an account nm from accounts array (case-sensitive)
    - cat: string # Category name - Must match a category nm from categories array (case-sensitive)
    - auto: boolean # Auto-add to planner flag (typically true for recurring)
    - sch: array # ARRAY of schedule objects - REQUIRED, must contain at least 1 schedule

  optional_fields:
    - des: string # Description (0-1000 chars, trimmed)
    - bnk: string # Bank statement name for transaction matching
    - trk: boolean # Track actual spending - accumulate transactions until budget is met
    - xfr: string # Transfer destination account name (REQUIRED for Transfer items, null for Income/Expense)
              # Must match an account nm from accounts array (case-sensitive)
              # MUST be different from act (cannot transfer to same account)

  forbidden_fields:
    - 🚨 NEVER include "sort" field - it is auto-generated by the system

  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimmed (if provided)
    - act: Must exactly match an account nm (case-sensitive)
    - cat: Must exactly match a category nm (case-sensitive)
    - xfr: For Transfer items (cat references a typ="T" category):
      * REQUIRED - must match an account nm (case-sensitive)
      * MUST be different from act (cannot transfer to same account)
      * For Income/Expense items: must be null/undefined
    - auto: Boolean value (true/false)
    - sch: REQUIRED array field - must contain at least 1 schedule object
    - bnk: Optional string for bank statement matching
    - trk: Optional boolean (true/false) for tracking actual spending
      * Set to true for variable spending items (groceries, gas, dining, shopping)
      * Set to false or omit for fixed payments (rent, insurance, utilities, salary)
      * When true, enables accumulation of multiple transactions to meet budget

schedule_object:
  required_fields:
    - amt: number # Amount in CENTS (must be positive integer, greater than 0)
    - rep: boolean # MUST be true (only recurring items should be captured)

  required_fields_for_recurring:
    - weekly: boolean # Weekly schedule (true) or monthly (false)
    - evy: number # Every N weeks/months (integer 1-99, default to 1 if pattern is every week/month)

  conditional_required_fields:
    - dts: array[number] # REQUIRED for monthly: days of month (1-31, or 32 for "last day"), min 1 item, max 31, no duplicates
    - dys: array[number] # REQUIRED for weekly: days of week (1-7), min 1 item, max 7, no duplicates

  optional_fields:
    - beg: string # Start date "YYYY-MM-DD" or ISO with time (recommended)
    - hasEnd: boolean # Has end date (if true, end is required)
    - end: string # End date "YYYY-MM-DD" or ISO with time (required if hasEnd=true)

  validation_rules:
    - amt: REQUIRED, must be positive integer > 0 (amount in CENTS)
    - rep: MUST be true (only capture recurring transactions)
    - weekly: REQUIRED boolean to specify weekly (true) or monthly (false) schedule
    - evy: Integer between 1-99 (frequency interval, use 1 for "every")
    - Date format: "YYYY-MM-DD" or full ISO "YYYY-MM-DDTHH:MM:SS.sssZ"
    - For weekly schedules (weekly: true):
      * dys array REQUIRED with days of week (1=Sunday...7=Saturday)
      * dys must have 1-7 unique values, no duplicates
      * dts array is ignored/omitted
      * evy is "every N weeks" (1-99)
    - For monthly schedules (weekly: false):
      * dts array REQUIRED with days of month (1-31, or 32 for "last day")
      * dts must have 1-32 unique values, no duplicates
      * Use 32 to represent "last day of month" (adjusts to 28/29/30/31 automatically)
      * dys array is ignored/omitted
      * evy is "every N months" (1-99)
    - beg (begin date) recommended for proper scheduling
    - If hasEnd is true, end date REQUIRED and must be after beg
    - End date must allow at least one occurrence
    - IMPORTANT: Only include items that repeat in the transaction data

CRITICAL_RULES:
  sort_order_rule:
    - 🚨 NEVER include "sort" or "sortOrder" fields in ANY object
    - Sort order is AUTOMATICALLY GENERATED by the system during restore
    - If you include "sort" in accounts, categories, or items, validation WILL FAIL
    - This applies to ALL objects: budget, accounts, categories, and items

  icon_name_rules:
    - 🚨 MUST use icon names from valid_icons list (case-insensitive)
    - NO variations or abbreviations - use the exact name
    - Common mappings to remember:
      * "Home" is not valid → use "House"
      * "Utensils" is not valid → use "UtensilsCrossed"
      * "Money" is not valid → use "DollarSign"
      * "Cash" is not valid → use "Wallet"
      * "Bank" is not valid → use "Landmark"
      * "Gas/Gasoline" is not valid → use "Fuel"

  recurring_only:
    - ONLY capture recurring transactions (bills, subscriptions, regular income)
    - DO NOT include one-time purchases or irregular transactions
    - Analyze patterns: if transaction repeats weekly/monthly, it's recurring
    - Look for: rent, utilities, subscriptions, salary, loan payments, insurance
    - Ignore: one-off purchases, irregular transfers, variable amounts without pattern
    - All schedules must have rep: true (no rep: false allowed)

  frequency_detection:
    - CRITICAL: Analyze ACTUAL days between transactions, not just count
    - Weekly pattern: transactions ~7 days apart (6-8 days)
      * Set: weekly=true, evy=1
      * Example: 9/5, 8/29, 8/22, 8/15 = WEEKLY (7 days between each)
    - Bi-weekly pattern: transactions ~14 days apart (13-15 days)
      * Set: weekly=true, evy=2
      * Example: 9/15, 9/1, 8/18, 8/4 = BI-WEEKLY (14 days between each)
    - Monthly pattern: transactions ~30 days apart (28-32 days)
      * Set: weekly=false, evy=1, dts=[day of month]
      * For last day of month payments: Use dts=[32]
      * Example: Rent on 31st of Jan, 28th of Feb, 31st of Mar → Use dts=[32]
    - PAYCHECK DETECTION: Count days between occurrences
      * If same payee appears every ~7 days → WEEKLY income
      * If same payee appears every ~14 days → BI-WEEKLY income
      * DO NOT assume bi-weekly just because it's a paycheck

  last_day_of_month_handling:
    - IMPORTANT: Use dts=[32] for transactions on last day of month
    - When to use 32:
      * Transactions consistently on 31st, 30th, or 28th/29th (end of month)
      * Payments that adjust to last available day (31st → 30th in April)
      * Rent/mortgage on month's end
    - Examples:
      * Jan 31, Feb 28, Mar 31 → Use dts=[32] (last day pattern)
      * Sep 30, Oct 31, Nov 30 → Use dts=[32] (last day pattern)
      * NOT Jan 30, Feb 28, Mar 30 → Use dts=[30] (fixed 30th, Feb is coincidence)
    - The value 32 automatically adjusts:
      * January: becomes 31st
      * February: becomes 28th or 29th
      * April/June/Sept/Nov: becomes 30th
      * Other months: becomes 31st

  grouping_similar_transactions:
    - GROUP multiple similar transactions into single recurring items
    - Examples of grouping:
      * Multiple grocery store visits → "Weekly Groceries" with average amount
      * Multiple gas station visits → "Weekly Gas" with average amount
      * Multiple coffee shop visits → "Coffee" with weekly/monthly schedule
      * Multiple restaurant visits → "Dining Out" with typical frequency
    - How to group:
      * Identify category pattern (groceries, gas, dining, entertainment)
      * Calculate average amount from all similar transactions
      * Determine frequency using ACTUAL day counting (see frequency_detection)
      * Create ONE item representing the pattern, not individual transactions
    - Use descriptive names: "Weekly Groceries" not "WALMART #1234"
    - IMPORTANT: Set "trk": true for grouped items (multiple transactions accumulate to budget)
    - Set "trk": false or omit for single predictable transactions (rent, insurance, salary)

  amounts:
    - ALL amounts are in CENTS (multiply dollars by 100)
    - Example: $25.99 must be 2599, not 25.99
    - Amounts must be positive integers (no decimals)
    - Amounts must be greater than 0
    - Balance can be negative, but schedule amounts cannot

  references:
    - Items reference accounts/categories by NAME, not by ID
    - Parent categories reference other categories by NAME, not by ID
    - All references are case-sensitive exact matches

  category_colors_and_icons:
    - ALL categories (both parent and subcategories) MUST have:
      * icn: Icon from valid_icons list, contextually relevant
      * clr: Text/foreground color as 6-digit hex (#RRGGBB)
      * bg: Background color as 6-digit hex (#RRGGBB)
    - Colors MUST be BRIGHT & HIGH-CONTRAST complementary pairs:
      * Blue (#0066FF) ↔ Orange (#FF6600)
      * Green (#00AA00) ↔ Red (#FF0044)
      * Purple (#8800FF) ↔ Yellow (#FFD700)
      * Cyan (#00CCFF) ↔ Red-Orange (#FF3300)
      * Magenta (#FF00AA) ↔ Green (#00FF44)
      * NO PASTELS - use saturated, vibrant colors only
    - Icon examples:
      * Housing → "House", Rent → "Building", Utilities → "Zap"
      * Transportation → "Car", Gas → "Fuel", Car Payment → "Key"
      * Food → "UtensilsCrossed", Groceries → "ShoppingCart", Coffee → "Coffee"
      * Insurance → "Shield", Life Insurance → "Heart", Auto Insurance → "Car"
      * Financial → "Landmark", Loans → "CreditCard", Transfers → "DollarSign"
      * Income → "TrendingUp", Salary → "Briefcase"

  data_types:
    - Strings: Must be valid UTF-8, properly escaped JSON strings
    - Numbers: Must be valid JSON numbers (no quotes), integers only for amounts
    - Booleans: Must be true or false (lowercase, no quotes)
    - Arrays: accounts/categories need minimum 1 item, items can be empty
    - Dates: String format "YYYY-MM-DD" or ISO "YYYY-MM-DDTHH:MM:SS.sssZ"
    - All strings are trimmed of leading/trailing whitespace

  no_extra_fields:
    - Every object must contain ONLY the specified fields
    - No additional properties are allowed at any level
    - This is strictly enforced by the validator

valid_icons:
  # 🚨 CRITICAL: Icon names must be from this list (case-insensitive, but no variations/abbreviations)
  # DO NOT use similar names or abbreviations - use the exact icon name
  # Example: Use "House" NOT "Home", use "UtensilsCrossed" NOT "Utensils"

  Complete list of valid icon names:
  - Armchair
  - Baby
  - Badge
  - BedDouble
  - Beer
  - Bike
  - Binary
  - BookOpen
  - Bot
  - Briefcase
  - Building
  - Building2
  - Bus
  - Cake
  - Calendar
  - Car
  - CarTaxiFront
  - Cat
  - ChartBar
  - CircleParking
  - CirclePlay
  - Coffee
  - CreditCard
  - Diamond
  - Dog
  - DollarSign
  - Droplet
  - Dumbbell
  - Eye
  - FileCheck
  - FileText
  - Film
  - Fish
  - Flower2
  - FolderKanban
  - Fuel
  - Gamepad2
  - Gift
  - GraduationCap
  - GripHorizontal
  - Handshake
  - Heart
  - House
  - Key
  - Landmark
  - Lock
  - Luggage
  - Monitor
  - Music
  - PartyPopper
  - PawPrint
  - PenTool
  - Phone
  - PiggyBank
  - Pill
  - Pizza
  - Plane
  - Rabbit
  - Receipt
  - Scissors
  - Shield
  - ShieldCheck
  - Shirt
  - ShoppingCart
  - Smile
  - Sparkles
  - SprayCan
  - Squirrel
  - Stethoscope
  - Target
  - Tent
  - TrainFront
  - Trash2
  - Trees
  - TrendingUp
  - Trophy
  - Turtle
  - Tv
  - Umbrella
  - Users
  - UtensilsCrossed
  - Vault
  - Wallet
  - Wifi
  - Wrench
  - Zap

  Common icon mappings (use the exact name on the right):
  - Home → House
  - Utensils → UtensilsCrossed
  - Food → UtensilsCrossed or ShoppingCart
  - Money → DollarSign
  - Cash → Wallet
  - Bank → Landmark
  - Card → CreditCard
  - Medical → Stethoscope or Pill
  - Health → Heart or Shield
  - Gas/Gasoline → Fuel
  - Groceries → ShoppingCart
  - Restaurant → UtensilsCrossed

EXAMPLE_STRUCTURE:
{
  "backupDate": "2024-01-15T10:30:00.000Z",
  "backupType": "complete",
  "budget": {
    "nm": "Personal Budget",
    "cur": "USD"
  },
  "accounts": [
    {
      "nm": "Main Checking",
      "des": "Primary checking account",
      "bal": 150000,
      "clr": "#0066FF",
      "bg": "#E5F4FF",
      "icn": "Wallet"
    },
    {
      "nm": "Savings Account",
      "des": "Emergency fund and savings",
      "bal": 500000,
      "clr": "#228B22",
      "bg": "#E8F8E8",
      "icn": "PiggyBank"
    }
  ],
  "categories": [
    {
      "typ": "I",
      "nm": "Income",
      "des": "All income sources",
      "icn": "TrendingUp",
      "clr": "#00AA00",
      "bg": "#FF0044"
    },
    {
      "typ": "I",
      "nm": "Salary",
      "des": "Employment income - DIFFERENT name from parent 'Income'",
      "icn": "Briefcase",
      "clr": "#0066FF",
      "bg": "#FF6600",
      "par": "Income"
    },
    {
      "typ": "E",
      "nm": "Housing",
      "des": "All housing expenses",
      "icn": "House",
      "clr": "#8800FF",
      "bg": "#FFD700"
    },
    {
      "typ": "E",
      "nm": "Rent/Mortgage",
      "des": "Monthly housing payment - DIFFERENT name from parent 'Housing'",
      "icn": "Building",
      "clr": "#00CCFF",
      "bg": "#FF3300",
      "par": "Housing"
    },
    {
      "typ": "E",
      "nm": "Utilities",
      "des": "Electricity, gas, water - DIFFERENT name from parent 'Housing'",
      "icn": "Zap",
      "clr": "#FF00AA",
      "bg": "#00FF44",
      "par": "Housing"
    },
    {
      "typ": "E",
      "nm": "Insurance",
      "des": "All insurance expenses",
      "icn": "Shield",
      "clr": "#FF3300",
      "bg": "#00CCFF"
    },
    {
      "typ": "E",
      "nm": "Life Insurance",
      "des": "Life insurance premiums - DIFFERENT name from parent 'Insurance'",
      "icn": "Heart",
      "clr": "#8800FF",
      "bg": "#FFD700",
      "par": "Insurance"
    },
    {
      "typ": "E",
      "nm": "Auto Insurance",
      "des": "Vehicle insurance premiums - DIFFERENT name from parent 'Insurance'",
      "icn": "Car",
      "clr": "#0066FF",
      "bg": "#FF6600",
      "par": "Insurance"
    }
  ],
  "items": [
    {
      "nm": "Monthly Salary",
      "des": "Regular paycheck - DIFFERENT name from category 'Salary'",
      "act": "Main Checking",
      "cat": "Salary",
      "auto": true,
      "sch": [{
        "amt": 500000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [15],
        "beg": "2024-01-15"
      }]
    },
    {
      "nm": "Rent Payment",
      "des": "Monthly apartment rent - DIFFERENT name from category 'Rent/Mortgage'",
      "act": "Main Checking",
      "cat": "Rent/Mortgage",
      "auto": true,
      "sch": [{
        "amt": 150000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [1],
        "beg": "2024-01-01"
      }]
    },
    {
      "nm": "Life Insurance Premium",
      "des": "Monthly life insurance payment - DIFFERENT name from category 'Life Insurance'",
      "act": "Main Checking",
      "cat": "Life Insurance",
      "auto": true,
      "bnk": "BANNER LIFE",
      "sch": [{
        "amt": 9791,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [20],
        "beg": "2024-01-20"
      }]
    },
    {
      "nm": "Weekly Groceries",
      "des": "Grouped from multiple grocery stores - DIFFERENT name from category 'Groceries'",
      "act": "Main Checking",
      "cat": "Groceries",
      "auto": true,
      "trk": true,
      "bnk": "GROCERY",
      "sch": [{
        "amt": 5000,
        "rep": true,
        "weekly": true,
        "evy": 1,
        "dys": [3],
        "beg": "2024-01-03"
      }]
    }
  ]
}`;
}

function getBackupSchemaReminders(): string {
  return `CRITICAL REMINDERS FOR VALID JSON:
1. 🚨 NEVER INCLUDE "sort" FIELD - It will cause validation to fail! Sort order is auto-generated.
2. 🚨 ICON NAMES: Use names from valid_icons list (case-insensitive, but no variations/abbreviations)
3. 🚨 ALL ACCOUNTS MUST HAVE: icn, clr, and bg fields - NO EXCEPTIONS!
4. 🚨 ACCOUNT ICONS MUST BE UNIQUE - No duplicate icons across accounts!
5. ONLY RECURRING TRANSACTIONS - no one-time purchases or irregular items
6. GROUP similar transactions (groceries, gas, dining) into single items
7. ALL schedules must have rep: true (recurring only)
8. ALL amounts in CENTS (multiply dollars by 100, use average for grouped)
9. ALL items MUST reference existing account/category NAMES using "act" and "cat" fields (case-sensitive)
10. Use descriptive names: "Weekly Groceries" not "WALMART #1234"
11. Parent categories reference other category NAMES (not IDs)
12. Dates: "YYYY-MM-DD" or full ISO format with time
13. Category type must be EXACTLY "I", "E", or "T" (case-sensitive)
14. NO extra fields allowed - strict validation enforced
15. Weekly: set weekly=true, provide dys array (1=Sunday...7=Saturday)
16. Monthly: set weekly=false, provide dts array (1-31 for days, 32 for "last day")
17. All names trimmed, max 50 chars, no whitespace-only
18. "sch" is REQUIRED for every item - must be an ARRAY containing schedule objects
19. FREQUENCY DETECTION: Count ACTUAL days between occurrences
    - ~7 days apart = WEEKLY (not bi-weekly!)
    - ~14 days apart = BI-WEEKLY
    - ~30 days apart = MONTHLY
20. ALL categories MUST have icn, clr, and bg fields (no exceptions)
21. Colors must be complementary: clr and bg should be opposite on color wheel
22. Set trk: true for grouped transactions, false/omit for single fixed payments
23. CRITICAL FIELD NAMES: Use "act" (account), "cat" (category), "sch" (schedule array) - NOT full names`;
}

export class PromptGenerationService {
  /**
   * Generate a comprehensive budget creation prompt from transaction data
   * This is the full prompt with schema validation, color themes, and all rules
   */
  static generateBudgetPrompt(
    transactionText: string,
    colorTheme: ColorTheme,
    budgetName: string,
    currency: string,
    fileSections: FileSection[],
  ): string {
    const currentDate = new Date().toISOString().split('T')[0];
    const colorInstructions = getColorThemeInstructions(colorTheme);
    const themeConfig = COLOR_THEMES[colorTheme];

    // Build transaction sections with clear headers for each file
    let transactionSections = '';
    let accountsList = '"Main Checking"';
    let accountsInstruction = '1 account: "Main Checking"';
    let accountNamesArray: string[] = ['Main Checking'];

    if (fileSections && fileSections.length > 0) {
      accountNamesArray = fileSections.map((a) => a.accountName);
      accountsList = accountNamesArray.map((name) => `"${name}"`).join(', ');
      accountsInstruction = `${fileSections.length} account${
        fileSections.length > 1 ? 's' : ''
      }: ${accountsList}`;

      transactionSections = '\n\n🚨 CRITICAL ACCOUNT INFORMATION 🚨\n';
      transactionSections += `You MUST create EXACTLY ${fileSections.length} account(s) with these EXACT names:\n`;
      fileSections.forEach(({ accountName }, index) => {
        transactionSections += `  ${index + 1}. "${accountName}"\n`;
      });
      transactionSections +=
        '\nDO NOT create any other accounts. DO NOT change these names.\n';
      transactionSections += `${'='.repeat(50)}\n\n`;
      transactionSections += 'Transactions to analyze:\n';
      transactionSections += `${'='.repeat(50)}\n\n`;

      fileSections.forEach(({ accountName, content }, index) => {
        transactionSections += `ACCOUNT ${index + 1}: "${accountName}"\n`;
        transactionSections += `⚠️ USE THE EXACT NAME "${accountName}" IN YOUR JSON OUTPUT ⚠️\n`;
        transactionSections += `${'-'.repeat(40)}\n`;
        transactionSections += `${content || transactionText}\n`;
        transactionSections += `${'='.repeat(50)}\n\n`;
      });
    } else {
      transactionSections = `\n\nTransactions to analyze:\n${transactionText}`;
    }

    return `## TASK INSTRUCTIONS

You will analyze bank transactions and create a complete budget backup in JSON format.

**Step-by-step approach:**
1. Parse all transactions from the provided files
2. Identify ONLY recurring patterns (monthly bills, weekly groceries, bi-weekly paychecks)
3. Group similar transactions into logical categories
4. Calculate amounts from the most recent transaction if balance is available
5. Use ${themeConfig.description.toLowerCase()} for categories
6. Generate valid JSON that matches the Zod schema exactly

**Important rules:**
- DO NOT include one-time purchases or irregular transactions
- Only create items with recurring schedules (rep=true)
- Group all similar expenses (e.g., all grocery stores → "Weekly Groceries")
- 🚨 CRITICAL: Use the EXACT account names provided - DO NOT make up or change account names${transactionSections}

=== CRITICAL: YOUR JSON MUST USE THIS EXACT STRUCTURE ===

Items MUST have these ABBREVIATED field names:
- "act" (account name string - NOT "accountName" or "accId")
- "cat" (category name string - NOT "categoryName" or "catId")
- "sch" as an ARRAY of schedule objects (NOT "schedule" or "schedules")
- "trk" (optional) for tracking actual spending

Example item structures:

🚨 CRITICAL EXAMPLES - PAY ATTENTION TO FIELD NAMES AND "trk" FIELD:

1️⃣ Fixed payment (NO "trk" field - omit entirely):
{
  "nm": "Bi-weekly Paycheck",
  "act": "Main Checking",           // ← MUST be "act" (account name)
  "cat": "Salary",                  // ← MUST be "cat" (category name)
  "auto": true,
  // ⚠️ NO "trk" field for fixed payments - OMIT IT COMPLETELY
  "sch": [{                         // ← MUST be "sch" as ARRAY of schedule objects
    "amt": 324500,
    "rep": true,
    "weekly": true,
    "evy": 2,
    "dys": [6],
    "beg": "2024-01-01"
  }]
}

2️⃣ Variable spending - GROCERIES (MUST have "trk": true):
{
  "nm": "Groceries",
  "act": "Main Checking",
  "cat": "Groceries",
  "auto": false,
  "trk": true,                      // ← REQUIRED for groceries!
  "sch": [{                         // ← Array with single schedule object
    "amt": 50000,                   // $500 budget
    "rep": true,
    "weekly": false,
    "evy": 1,
    "dts": [1],
    "beg": "2024-01-01"
  }]
}

3️⃣ Variable spending - GAS (MUST have "trk": true):
{
  "nm": "Gas",
  "act": "Main Checking",
  "cat": "Transportation",
  "auto": false,
  "trk": true,                      // ← REQUIRED for gas!
  "sch": [{                         // ← Array with single schedule object
    "amt": 20000,                   // $200 budget
    "rep": true,
    "weekly": false,
    "evy": 1,
    "dts": [1],
    "beg": "2024-01-01"
  }]
}

=== ZOD SCHEMA YOUR OUTPUT MUST VALIDATE AGAINST ===
${getBackupSchemaPrompt()}

=== CRITICAL REMINDERS ===
${getBackupSchemaReminders()}

🚨 CRITICAL ACCOUNT CREATION RULES 🚨:
- You MUST create EXACTLY ${
      fileSections?.length || 1
    } account(s) - no more, no less
- Account names MUST BE EXACTLY: ${accountsList}
- DO NOT create accounts with ANY other names
- DO NOT modify, abbreviate, or change these account names in ANY way
- Each account in your JSON output MUST have "nm" field matching one of: ${accountsList}
- If you create accounts with different names, YOUR OUTPUT WILL BE REJECTED

REQUIRED ROOT STRUCTURE:
{
  "backupDate": "${currentDate}T00:00:00.000Z",
  "backupType": "complete",
  "budget": {
    "nm": "${budgetName}",
    "cur": "${currency}"
  },
  "accounts": [...],   // Your accounts here
  "categories": [...], // Your categories here
  "items": [...]       // Your items with NESTED schedule objects
}

Create EXACTLY:
- ${accountsInstruction}
  🚨 ACCOUNT NAME VERIFICATION 🚨:
  - Account 1 MUST have nm: "${accountNamesArray[0] || 'Main Checking'}"
${accountNamesArray
  .slice(1)
  .map((name, i) => `  - Account ${i + 2} MUST have nm: "${name}"`)
  .join('\n')}
  - DO NOT use any other names like "BOA", "Chase", "Wells Fargo", etc.
  - Use EXACTLY the names specified above, character for character

  🚨 ACCOUNT ICON & COLOR REQUIREMENTS (CRITICAL) 🚨:
  - bal: Starting balance in minor units/cents (calculate from most recent transaction if possible)
  - icn: REQUIRED - Choose unique icon from valid_icons list for EACH account
    * Each account MUST have a DIFFERENT icon (NO duplicates!)
    * Suggested account icons: Wallet, CreditCard, PiggyBank, Landmark, DollarSign, Vault, Building
    * Example: Account 1 uses "Wallet", Account 2 uses "PiggyBank", Account 3 uses "Landmark"
  - clr: REQUIRED - Text/foreground color as 6-digit hex (#RRGGBB)
  - bg: REQUIRED - Background color as 6-digit hex (#RRGGBB), complementary to clr
    * Recommended account color pairs (high contrast):
      - Blue: clr="#0066FF", bg="#E5F4FF"
      - Green: clr="#228B22", bg="#E8F8E8"
      - Purple: clr="#8800FF", bg="#F4E5FF"
      - Orange: clr="#FF6600", bg="#FFE5CC"
      - Red: clr="#D62828", bg="#FFE5E5"
      - Teal: clr="#008B8B", bg="#E0F7F7"
    * Each account should have a unique color combination
- Income category (typ="I", nm="Income") with subcategories like "Salary", "Freelance" if multiple income sources detected
- Top-level expense categories (typ="E"): Housing, Transportation, Food, Entertainment, Healthcare, Shopping

CATEGORY REQUIREMENTS - ALL CATEGORIES MUST HAVE:
- icn: Icon from valid_icons list (case-insensitive, but must be exact icon name)
- clr: Text color as 6-digit hex
- bg: Background color as 6-digit hex (complementary to clr)

${colorInstructions}

REQUIRED CATEGORIES & SUBCATEGORIES:
- Create a separate top-level "Insurance" category (typ="E") for ALL insurance types
- Top-level categories: Housing, Transportation, Food, Entertainment, Healthcare, Shopping, Insurance, Financial, Services

🚨 CRITICAL NAMING RULES FOR CATEGORIES:
1. Subcategories MUST have DIFFERENT names than their parent category
   - WRONG: Parent "Food" with subcategory "Food"
   - CORRECT: Parent "Food" with subcategories "Groceries", "Dining Out", "Coffee"
2. Items MUST have DIFFERENT names than their category or parent category
   - WRONG: Item "Gas" in category "Gas"
   - CORRECT: Item "Weekly Gas" in category "Gas"
3. Avoid single subcategory under a parent
   - If only ONE subcategory exists, consider making it a top-level category instead
   - Prefer at least 2-3 subcategories per parent to justify the hierarchy
4. Avoid single item in a category/subcategory
   - If only ONE item would go in a category, consider using a broader category
   - Prefer at least 2+ items per category to justify its existence

- Subcategories (use "par" field to reference parent category name):
  * Under "Housing": "Rent/Mortgage", "Utilities", "Home Maintenance"
  * Under "Transportation": "Fuel & Gas", "Vehicle Payment", "Auto Maintenance", "Public Transit"
  * Under "Food": "Groceries", "Dining Out", "Coffee"
  * Under "Entertainment": "Streaming Services", "Movies & Events", "Hobbies"
  * Under "Shopping": "Clothing", "Electronics", "General Shopping"
  * Under "Healthcare": "Medical Care", "Medications", "Health Services"
  * Under "Insurance": "Life Insurance", "Auto Insurance", "Home/Renters Insurance", "Health Insurance"
  * Under "Financial": "Loans", "Credit Cards", "Retirement Savings", "Investment Contributions", "Banking Fees"
  * Under "Services": "Subscriptions", "Professional Services", "Personal Services"

CRITICAL - DETECTING RECURRING TRANSFERS:
🚨 IMPORTANT: Distinguish between transfers and expenses!

TRANSFERS (typ="T") - Money moving between YOUR liquid accounts:
1. SAVINGS AUTOMATION:
   - Regular transfers FROM checking TO savings
   - Common patterns: "Transfer to Savings", "Auto Save", "Savings Transfer"
   - Money is still yours, just in different account
   - Weekly/bi-weekly/monthly on consistent dates

2. CASH FLOW MANAGEMENT:
   - Moving money back from savings to checking
   - Common patterns: "Transfer from Savings", "Withdrawal", "Savings to Checking"
   - Balancing between accounts

How to identify transfers:
- Look for descriptions like: "Transfer to Savings", "Auto Save", "Transfer from Savings"
- Match debits from checking with credits to savings (or vice versa)
- Money is still yours, just in a different account

How to create Transfer items:
{
  "nm": "Monthly Savings Transfer",
  "des": "Automated savings (every 15th of month)",
  "act": "Main Checking",          // Source account
  "xfr": "Savings Account",         // Destination (REQUIRED for transfers)
  "cat": "Savings Transfer",        // Transfer category (typ="T")
  "auto": true,
  "sch": [{ "amt": 50000, "rep": true, "weekly": false, "evy": 1, "dts": [15] }]
}

EXPENSES (typ="E") - NOT transfers:
1. CREDIT CARD PAYMENTS:
   - Regular payments from checking to pay credit card bills
   - Common patterns: "Payment to [Card]", "CC Payment", "[Bank] Card Payment"
   - These are EXPENSES (money left your liquid checking/savings accounts)
   - May vary in amount (pay off balance) or be fixed (minimum payment)
   - Create under "Credit Cards" expense category
   - NO "xfr" field for expenses

2. INVESTMENT CONTRIBUTIONS:
   - 401k, IRA, brokerage contributions
   - Common patterns: "401k Contribution", "IRA Deposit", "Vanguard Transfer", "Fidelity"
   - These are EXPENSES (money left your liquid checking/savings accounts)
   - Create under "Retirement Savings" or "Investment Contributions" expense category
   - Often bi-weekly (with paycheck) or monthly
   - NO "xfr" field for expenses

3. LOAN/DEBT PAYMENTS:
   - Student loans, car loans, personal loans
   - These are EXPENSES (settling debt obligations, money left your accounts)
   - Create under "Loans" expense category
   - NO "xfr" field for expenses

Example Credit Card Payment (EXPENSE):
{
  "nm": "Credit Card Payment",
  "des": "Monthly credit card bill payment (averaged from recent payments)",
  "act": "Main Checking",
  "cat": "Credit Cards",            // Expense category
  "auto": true,
  // NO "xfr" field for expenses
  "sch": [{ "amt": 150000, "rep": true, "weekly": false, "evy": 1, "dts": [5] }]
}

Example Investment Contribution (EXPENSE):
{
  "nm": "401k Contribution",
  "des": "Bi-weekly retirement contribution (with each paycheck)",
  "act": "Main Checking",
  "cat": "Retirement Savings",      // Expense category
  "auto": true,
  // NO "xfr" field for expenses
  "sch": [{ "amt": 30000, "rep": true, "weekly": true, "evy": 2, "dys": [6] }]
}

KEY DIFFERENCES:
- Transfer items: MUST have "xfr" field (destination account within system - checking or savings only)
- Expense items: NO "xfr" field (money leaves the system entirely)
- Credit cards/investments/loans are NOT accounts in the system, so payments to them are expenses

MATCHING TRANSFERS ACROSS ACCOUNTS:
- If you have MULTIPLE account files, look for matching debit/credit pairs:
  * Debit from "Checking" on 1/15 = Credit to "Savings" on 1/15
  * These are ONE transfer, not two separate items
  * Create the transfer item under the SOURCE account (where money leaves)
- If you only have ONE account file:
  * You'll only see the debit side (money leaving checking to savings)
  * Still create the transfer item if it's recurring
  * Use the savings account name from transaction description for "xfr" field

WHEN TO INCLUDE TRANSFERS:
- Include if the transfer happens 3+ times in the data (same as income/expenses)
- Include if it's clearly automated/scheduled (even if only 2 occurrences but very consistent)
- Skip one-time or irregular manual transfers

CRITICAL RULES FOR FUTURE BUDGET:
- This is a FORWARD-LOOKING budget - ignore past one-time purchases
- ONLY create items with recurring schedules (rep=true)

FREQUENCY DETECTION - EXTREMELY IMPORTANT:
- Count the actual days between each occurrence of the same transaction
- Weekly = every 6-8 days (set weekly=true, evy=1)
- Bi-weekly = every 13-15 days (set weekly=true, evy=2)
- Monthly = every 28-32 days (set weekly=false, evy=1)
- For paychecks/salary: Look at ACTUAL dates, not just count of occurrences
  * If dates are ~7 days apart → WEEKLY paycheck
  * If dates are ~14 days apart → BI-WEEKLY paycheck
  * Example: transactions on 9/5, 8/29, 8/22, 8/15 = WEEKLY (7 days apart)

MONTHLY SCHEDULE DATES - SPECIAL VALUES:
- For monthly schedules, use the "dts" array with date values 1-31
- SPECIAL VALUE 32: Use 32 to represent "last day of any month" (handles Feb 28/29, 30-day months, 31-day months)
  * Example: "dts": [32] means last day of every month (Jan 31, Feb 28/29, Mar 31, etc.)
- For specific dates, use 1-31: "dts": [15] means 15th of every month
- Multiple dates allowed: "dts": [1, 15] means 1st and 15th of every month

🚨 CRITICAL: THE "trk" FIELD - MUST BE SET CORRECTLY 🚨
The "trk" field determines whether an item tracks actual spending against a budget:
- "trk": true = Item accumulates multiple transactions toward a budget amount
- "trk": false OR omitted = Item is a single fixed payment

REQUIRED TO HAVE "trk": true (VARIABLE SPENDING CATEGORIES):
✅ Groceries - ALWAYS set "trk": true (multiple stores, variable amounts)
✅ Gas/Fuel - ALWAYS set "trk": true (multiple gas stations, variable amounts)
✅ Dining Out/Restaurants - ALWAYS set "trk": true (multiple restaurants)
✅ Coffee/Cafes - ALWAYS set "trk": true (multiple coffee shops)
✅ Shopping/Retail - ALWAYS set "trk": true (multiple stores)
✅ Entertainment - ALWAYS set "trk": true (movies, events, activities)
✅ Personal Care - ALWAYS set "trk": true (haircuts, spa, etc.)
✅ Home Improvement - ALWAYS set "trk": true (hardware stores, supplies)

MUST NOT HAVE "trk" field (FIXED PAYMENTS - omit the field entirely):
❌ Rent/Mortgage - Fixed monthly payment
❌ Insurance payments - Fixed amounts
❌ Salary/Income - Fixed amounts
❌ Subscriptions (Netflix, Spotify, etc.) - Fixed recurring charges
❌ Utility bills - Single monthly payment per utility
❌ Loan payments - Fixed monthly amounts
❌ Phone/Internet bills - Fixed monthly charges

TRANSACTION GROUPING:
- Combine all grocery purchases into ONE weekly "Groceries" budget item WITH "trk": true
- Combine all gas/fuel purchases into ONE weekly/biweekly "Gas" budget item WITH "trk": true
- Combine all restaurant/dining into ONE weekly "Dining Out" budget item WITH "trk": true
- Average amounts across multiple occurrences to find typical spending
- NO ONE-TIME ITEMS - the budget is for planning future expenses

CRITICAL - HANDLING PAYMENT DATE VARIATIONS & DUPLICATES:
- If payment dates vary for the same vendor (e.g., 1st one month, 2nd another):
  * This is ONE monthly payment, NOT multiple payments per month
  * Use the earliest or most common date
  * NEVER create multiple recurring dates (dts) for the same monthly bill
- Detection rules:
  * Dates <20 days apart = SAME bill (payment variation/processing delay)
  * Dates ~30 days apart = Separate billing cycles
  * Consecutive dates (12th, 13th, 14th) = SAME payment, use earliest (12th)
- Common patterns:
  * Cellular Service on 1st & 30th (month 1), 2nd (month 3):
    - WRONG: dts=[1,30] (creates 2 payments/month)
    - CORRECT: dts=[1] (single monthly payment)
  * Utility bill on 28th of month 1, 2nd of month 2 = SAME monthly bill
  * Insurance on 15th and 16th same month = processing delay, SAME payment
  * Subscription on 30th month 1, 1st month 2 = SAME monthly subscription
- Bills shift dates due to weekends/holidays - this is normal
- When in doubt, assume ONE payment per billing cycle

CRITICAL RULE - Do NOT Combine Different Merchant Names:
- Even if transactions occur on the same day with similar amounts, if the merchant names are different, they MUST be kept as separate budget items
- Example: "Salary/Regular Income from U.S. Dept. of XYZ" and "Department of XYZ Deposit" on the 1st of each month should be TWO separate items
- Only combine transactions if the consistent part of the merchant descriptions (used for the "bnk" field) are IDENTICAL
- This rule ensures accurate transaction matching and prevents confusion

CRITICAL RULE - Always Include ALL Recurring Income:
- ANY income that appears 3+ times over the data period MUST be included
- For irregular income (not strictly monthly/weekly/biweekly):
  * Calculate frequency: occurrences ÷ months of data
  * If averages to 0.5+ times per month: Create as MONTHLY with average monthly amount
  * If less frequent but still 3+ occurrences: Create as MONTHLY with (total ÷ months)
  * Examples: Freelance deposits, irregular bonuses, consulting payments, reimbursements
- Account balance validation: If excluding ANY income would result in negative balance, it MUST be included
- When in doubt about including income: ALWAYS INCLUDE IT
- Rationale: Missing income breaks budgets - users need visibility of ALL income sources even if irregular

CRITICAL RULE - Include Recurring Transfers, Credit Card Payments & Investments:
- ANY internal transfer (checking ↔ savings) that appears 3+ times MUST be included
  * Common recurring transfers: Automated savings, regular transfers between accounts
  * Transfer categories (typ="T") must be top-level (no parent allowed)
  * Transfer items MUST have "xfr" field with destination account name
- Credit card payments that appear 3+ times are EXPENSES (typ="E"), not transfers
  * Create under "Credit Cards" expense category (under "Financial" parent)
  * NO "xfr" field - money leaves your liquid accounts
  * May vary in amount (full balance) or be fixed (minimum payment) - average if variable
- Investment contributions that appear 3+ times are EXPENSES (typ="E"), not transfers
  * Create under "Retirement Savings" or "Investment Contributions" expense category
  * NO "xfr" field - money leaves your liquid accounts
  * Common patterns: 401k (bi-weekly), IRA (monthly), brokerage (monthly)

SPECIAL HANDLING - CREDIT CARDS & LOANS:
- If multiple payments to same credit card/loan in multiple months:
  * Create ONE monthly item with AVERAGED payment amount
  * Example: Card payments of $200, $300, $250 across 3 months = $250/month average
  * Use most common payment date or earliest date in month
- This reflects real-world payment patterns where people pay varying amounts

CRITICAL FIELD REQUIREMENTS:

1. DESCRIPTION FIELD (des) - Generic description + reasoning:
   - NEVER USE BRAND NAMES in "des" - use generic descriptions only
     * Use: "Mobile phone service", "Credit card payment", "Internet service"
     * Not: Company or brand names
   - EXPLAIN the logic used to create the schedule:
     * "Weekly grocery shopping (averaged $150 from 12 transactions)"
     * "Monthly credit card payment (averaged from multiple payments: $200-300 range)"
     * "Bi-weekly paycheck (detected every 14 days on Fridays)"
     * "Monthly cellular service (payment date varies 1st-3rd due to weekends)"

2. BANK NAME FIELD (bnk) - For AI-powered transaction matching:
   - OMIT for grouped/aggregated expenses (these combine multiple merchants):
     * Groceries (multiple stores aggregated weekly)
     * Gas (multiple stations aggregated weekly)
     * Dining (multiple restaurants aggregated weekly)
     * Coffee (multiple cafes aggregated weekly)
   - REQUIRED for specific recurring merchants - use the CONSISTENT PART that repeats:
     * Analyze multiple transactions to identify the stable portion
     * Use only the part that appears consistently across months
     * This handles variable transaction IDs, dates, and reference numbers
     * Examples of identifying the repeating part:
       - "SKYLINK WIRELESS*AUTOPAY 3847" → "SKYLINK WIRELESS*AUTOPAY 9213" → bnk: "SKYLINK WIRELESS"
       - "GLOBALNET 800-555-0100 TX4521" → "GLOBALNET 800-555-0100 TX8937" → bnk: "GLOBALNET 800-555-0100"
       - "STREAMFLIX.COM 10/23" → "STREAMFLIX.COM 11/23" → bnk: "STREAMFLIX.COM"
       - "FIRST NATIONAL CARD 1234 PMT" → "FIRST NATIONAL CARD 1234 EPAY" → bnk: "FIRST NATIONAL CARD 1234"
       - "Direct Deposit from TECHCORP INC 10/15" → "Direct Deposit from TECHCORP INC 10/30" → bnk: "Direct Deposit from TECHCORP"
   - The consistent part helps AI match transactions while handling monthly variations
   - Provides enough context to distinguish between similar accounts

=== OUTPUT FORMAT ===
Return ONLY valid JSON. No text, no backticks, no explanations.

=== FINAL VERIFICATION CHECKLIST ===
Before outputting your JSON, verify EVERY item below:

✓ Schema Compliance:
  - 🚨 ALL icon names (icn) match valid_icons list (no variations/abbreviations)
  - All amounts are integers in cents (multiply dollars by 100)
  - All dates are ISO format strings (YYYY-MM-DD or full ISO)
  - All required fields are present (nm, typ, icn, clr, bg for categories)
  - All schedules have "amt" field and appropriate schedule fields

✓ Account Requirements (CRITICAL):
  - 🚨 EVERY account has icn, clr, and bg fields (NO empty strings!)
  - 🚨 Each account has a UNIQUE icon (no duplicate icons across accounts)
  - Account colors are complementary with high contrast
  - Each account has a unique color combination
  - Verify: Account 1 icon ≠ Account 2 icon ≠ Account 3 icon, etc.

✓ Color Rules:
  - ALL income categories (typ="I") use ONLY green colors
  - NO expense categories (typ="E") use ANY shade of green
  - Services category specifically does NOT use green
  - Each category has a UNIQUE color combination
  - High contrast between text (clr) and background (bg)

✓ Frequency Detection:
  - Counted ACTUAL days between transactions (not just occurrences)
  - Weekly items set to weekly=true, evy=1 (6-8 days apart)
  - Bi-weekly items set to weekly=true, evy=2 (13-15 days apart)
  - Monthly items set to weekly=false, evy=1 (28-32 days apart)

✓ Transaction Grouping:
  - Similar transactions grouped (all groceries → one "Groceries" item)
  - NO one-time purchases included (rep=true for all items)

✓ "trk" Field Usage (CRITICAL):
  - "trk": true for ALL variable spending (Groceries, Gas, Dining, Coffee, Shopping)
  - "trk" field OMITTED for fixed payments (Rent, Insurance, Salary, Subscriptions)
  - NEVER set "trk": false - either set to true or omit the field entirely

✓ Description and Bank Name Fields:
  - NO brand names in "des" field (generic descriptions only)
  - ALL items have "bnk" field populated with merchant/vendor identifiers
  - Amounts averaged across multiple occurrences

✓ Category Structure:
  - Income category with appropriate subcategories if multiple income sources
  - All required expense categories created (Housing, Transportation, etc.)
  - Proper parent-child relationships using "par" field
  - Insurance as separate top-level category for ALL insurance types
  - 🚨 NO subcategories have the same name as their parent category
  - 🚨 NO items have the same name as their category or parent category
  - 🚨 Avoid single subcategories - aim for 2-3+ subcategories per parent
  - 🚨 Avoid single items per category - aim for 2+ items per category

=== CRITICAL: FINAL REVIEW ===
Before outputting your JSON, carefully review and verify that:
1. Your JSON validates against ALL rules in the Zod schema documentation provided above
2. Your JSON is syntactically valid and would pass JSON.parse() without errors
3. Every single validation rule and requirement has been followed
4. EVERY item's "des" field includes reasoning about how the schedule was determined
5. Credit card/loan payments with multiple transactions are averaged into ONE monthly item
6. 🚨 ACCOUNT NAMES: Verify you have EXACTLY ${
      fileSections?.length || 1
    } account(s) with names: ${accountsList}
7. 🚨 ACCOUNT ICONS: Verify EVERY account has icn, clr, and bg fields (NOT empty strings!)
8. 🚨 ACCOUNT ICONS UNIQUE: Verify each account has a DIFFERENT icon (no duplicates!)
9. 🚨 BUDGET NAME: Verify budget.nm is EXACTLY "${budgetName}"
10. 🚨 CURRENCY: Verify budget.cur is EXACTLY "${currency}"

If ANY verification fails, fix the issue before outputting the JSON.

The response must be valid JSON that can be directly parsed by JSON.parse().`;
  }

  /**
   * Generate a transaction matching prompt for planner mode
   * @param accountSections - Account sections with scheduled items and transactions
   * @param budgetCurrency - The currency of the budget (e.g., 'USD', 'EUR')
   */
  static generatePlannerMatchingPrompt(
    accountSections: PlannerFileSection[],
    budgetCurrency?: string,
  ): string {
    const sectionsText = accountSections
      .map(
        (section) => `
ACCOUNT: ${section.accountName}
=================================

UPCOMING SCHEDULED ITEMS FOR THIS ACCOUNT:
${
  section.scheduledItems.length > 0
    ? section.scheduledItems
        .map(
          (item: any, index: number) =>
            `${index + 1}. ${
              item.itemName || item.nm || 'Unknown'
            } - Amount: $${((item.amount || item.amt || 0) / 100).toFixed(
              2,
            )} - Date: ${item.date} - ItemID: ${item.itemId} - Position: ${
              item.pos
            }${item.trk ? ' - TRACKS SPENDING (trk=true)' : ''}${
              item.frequency ? ` - Frequency: ${item.frequency}` : ''
            }${
              item.periodStart && item.periodEnd
                ? ` - Period: ${item.periodStart} to ${item.periodEnd}`
                : ''
            }`,
        )
        .join('\n')
    : 'No scheduled items found for this account'
}

BANK TRANSACTIONS FOR ${section.accountName}:
${section.content}
`,
      )
      .join('\n\n');

    const exampleStructure =
      accountSections.length > 1
        ? `,\n  ${accountSections
            .slice(1)
            .map((s) => `"${s.accountName}": []`)
            .join(',\n  ')}`
        : '';

    return `TRANSACTION MATCHING TASK
Match bank transactions to scheduled budget items.

${sectionsText}

==== TWO TYPES OF ITEMS ====

1. FIXED ITEMS (no trk=true): Match ONE transaction per occurrence
   - Amount within $5, date within tolerance (weekly:2d, bi-weekly:3d, monthly:5d)
   - Examples: Netflix $15.99→1 charge, Paycheck $3000→1 deposit

2. TRACKING ITEMS (trk=true): Match ALL qualifying transactions in period
   - Budget amount is spending limit, not transaction amount
   - Find ALL matches: groceries, gas, dining in the period range
   - Example: "Groceries" 09/28-10/04 → match TRADER JOES, WALMART, SAFEWAY if in range

==== MATCHING RULES ====

QUALITY: Only confident matches. Empty arrays OK. No guessing.

FIXED ITEMS:
• Amount: within $5
• Date: weekly±2d, bi-weekly±3d, monthly±5d
• Description: should match item name
• Result: ONE match per occurrence

TRACKING ITEMS:
• Use Period range (ignore scheduled amount)
• Match ALL in category:
  - Groceries: WALMART, SAFEWAY, TRADER JOES, KROGER, WHOLE FOODS, etc.
  - Gas: SHELL, CHEVRON, BP, EXXON, MOBIL, etc.
  - Dining: Any RESTAURANT, CAFE, GRILL, fast food, delivery
• Include ALL qualifying transactions with same itemId/pos
• Overlaps: match to FIRST item only

TRANSFER ITEMS (typ="T"):
• Transfers move money between checking and savings accounts
• Look for patterns: "Transfer to Savings", "Auto Save", "Transfer from Savings"
• Match debits from checking OR credits to savings (internal movements)
• Amount should match within $5, date within tolerance
• These are scheduled recurring transfers, not one-time movements
• Result: ONE match per scheduled occurrence (like fixed items)

EXPENSE ITEMS - Credit Cards & Investments:
• Credit card payments: "Payment to [Card]", "CC Payment", "[Bank] Card"
  - These are EXPENSES (money leaving checking/savings)
  - Match to scheduled credit card payment items
  - Amount may vary (full balance) or be fixed (minimum payment)
• Investment contributions: "401k", "IRA", "Vanguard", "Fidelity"
  - These are EXPENSES (money leaving checking/savings)
  - Match to scheduled investment contribution items
  - Often bi-weekly (with paycheck) or monthly
• Loan payments: "Student Loan", "Car Payment", "Loan Payment"
  - These are EXPENSES (money leaving checking/savings)
  - Match to scheduled loan payment items
  - Typically monthly, fixed amounts

EXAMPLE - Tracking with multiple matches:
"Weekly Groceries" trk=true, Period: 09/28-10/04, ItemID: ABC123, Pos: 2
Transactions: TRADER JOES 09/28, WALMART 09/29, SAFEWAY 09/30
Result: ALL 3 in one event with itemId:ABC123, eventPos:2

==== OUTPUT FORMAT ====

Return JSON with hierarchical matches structure. Each match must include: date, description, amount, and hash (from the Hash column in transactions).

{
  "matches": {
    "${accountSections[0]?.accountName || 'BOA'}": [
      {
        "itemId": "from_scheduled_item",
        "eventPos": number,
        "itemName": "item_name",
        "isTracking": boolean,
        "period": "date_range",  // Only if tracking
        "matches": [
          {"date": "YYYY-MM-DD", "description": "merchant", "amount": -00.00, "hash": "use_hash_from_transaction"}
          // Multiple for tracking items, single for fixed
        ]
      }
    ]${
      exampleStructure
        ? `,
    ${accountSections
      .slice(1)
      .map((s) => `"${s.accountName}": []`)
      .join(',\n    ')}`
        : ''
    }
  }
}

IMPORTANT: Use the exact hash value from the Hash column in the transaction data, not a concatenated string.

REMINDERS:
• Tracking items: include ALL qualifying transactions in period
• Fixed items: ONE match per occurrence
• High confidence only - empty arrays OK
• No separate "transactions" array${
      budgetCurrency
        ? `

CURRENCY VALIDATION:
- This budget uses ${budgetCurrency} currency
- If the transactions appear to use a different currency (e.g., different currency symbols, € instead of $, £ instead of $, or amounts that suggest a different currency), return an error:
{
  "error": "Currency mismatch: Transactions appear to be in [DETECTED_CURRENCY] but budget is configured for ${budgetCurrency}"
}`
        : ''
    }`;
  }

  /**
   * Generate error correction prompt for validation failures
   */
  static generateErrorCorrectionPrompt(validationErrors: string[]): string {
    return `The budget JSON you generated has some validation errors. Please fix these issues and generate a corrected version:

${validationErrors.map((err, i) => `${i + 1}. ${err}`).join('\n')}

Please generate the complete corrected JSON object that validates against the schema.`;
  }

  /**
   * Generate a refinement prompt for improving AI results
   */
  static generateRefinementPrompt(
    originalResponse: string,
    refinementInstructions: string,
  ): string {
    return `Please refine the following budget based on these additional instructions:

ORIGINAL BUDGET:
${originalResponse}

REFINEMENT INSTRUCTIONS:
${refinementInstructions}

Generate the complete updated budget JSON maintaining the same structure.`;
  }
}
