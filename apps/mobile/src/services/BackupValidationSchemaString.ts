/**
 * YAML Schema Description for Budget Backup JSON Format
 *
 * This module exports a YAML string that describes the exact JSON structure
 * required for budget backup/restore operations. This YAML is designed to be
 * included in AI prompts to ensure generated JSON is fully compliant.
 */

export const backupSchemaYAML = `
# Budget Backup JSON Schema - Recurring Transactions Only
# This schema is for capturing RECURRING transactions from bank/financial data
# DO NOT include one-time purchases or irregular transactions

root_object:
  required_fields:
    - version: string # Format: X, X.Y, or X.Y.Z (e.g., "1.0", "1.0.0")
    - backupDate: string # ISO 8601 format with or without time (e.g., "2024-01-15" or "2024-01-15T10:30:00.000Z")
    - backupType: string # Must be EXACTLY "partial" or "complete" (case-sensitive)
    - budget: object # Budget metadata (see budget_object below)
    - accounts: array # Array of account objects - MINIMUM 1 required
    - categories: array # Array of category objects - MINIMUM 1 required
    - items: array # Array of item objects (can be empty)
  
  validation_rules:
    - NO additional fields allowed at root level (strict validation)
    - All field names are case-sensitive
    - Version must match pattern: X, X.Y, or X.Y.Z (e.g., "1.0", "1.0.0")
    - accounts array must have at least 1 account
    - categories array must have at least 1 category
    - items array can be empty but must be present

budget_object:
  required_fields:
    - nm: string # Budget name (1-50 chars, trimmed, no whitespace-only)
    - cur: string # Currency code (EXACTLY 3 uppercase letters, e.g., "USD", "EUR")
    - sort: number # Sort order (integer 0-999999)

  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - cur: Must match pattern ^[A-Z]{3}$ (exactly 3 uppercase letters)
    - sort: Integer between 0 and 999999

account_object:
  required_fields:
    - nm: string # Account name (1-50 chars, trimmed, no whitespace-only)
    - des: string # Description (0-1000 chars, trimmed) - defaults to empty string if omitted
    - sort: number # Sort order (integer 0-999999)
  
  optional_fields:
    - bal: number # Balance in CENTS (integer, can be negative, must be finite)
    - clr: string # Text color - 6-digit hex (#RRGGBB) or empty string
    - bg: string # Background color - 6-digit hex (#RRGGBB) or empty string
    - icn: string # Icon name - must be from valid icon list or empty
  
  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimming
    - Account names must be unique (case-insensitive comparison)
    - sort: Integer between 0 and 999999
    - bal: Must be integer (no decimals), finite number
    - clr/bg: Must match ^#[0-9A-Fa-f]{6}$ or be empty string
    - icn: Must be from BudgetingIcons list (see valid_icons section)

category_object:
  required_fields:
    - typ: string # Type - EXACTLY "I" for Income or "E" for Expense (case-sensitive)
    - nm: string # Category name (1-50 chars, trimmed, no whitespace-only)
    - icn: string # REQUIRED - Icon name from valid_icons list (contextually relevant)
    - clr: string # REQUIRED - Text/foreground color as 6-digit hex (#RRGGBB)
    - bg: string # REQUIRED - Background color as 6-digit hex (#RRGGBB), complementary to clr
  
  optional_fields:
    - des: string # Description (0-1000 chars, trimmed)
    - sort: number # Sort order (integer 0-999999) - optional, defaults if omitted
    - par: string # Parent category NAME (not ID) - must exist in same categories array
  
  validation_rules:
    - NO additional fields allowed (strict validation)
    - typ: Must be EXACTLY "I" or "E" (case-sensitive, no other values)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimming
    - Category names must be unique within same type (case-insensitive)
    - sort: Integer between 0 and 999999 (if provided)
    - icn: REQUIRED - Must be from BudgetingIcons list (see valid_icons section)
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
    - accountName: string # Must match an account name from accounts array (case-sensitive)
    - categoryName: string # Must match a category name from categories array (case-sensitive)
    - auto: boolean # Auto-add to planner flag (typically true for recurring)
    - sort: number # Sort order (integer 0-999999)
    - schedule: object # Schedule configuration - REQUIRED, must be recurring (rep: true)

  optional_fields:
    - des: string # Description (0-1000 chars, trimmed)
    - bnk: string # Bank statement name for transaction matching
    - trk: boolean # Track actual spending - accumulate transactions until budget is met
  
  validation_rules:
    - NO additional fields allowed (strict validation)
    - nm: 1-50 characters after trimming, cannot be only whitespace
    - des: Maximum 1000 characters after trimming (if provided)
    - accountName: Must exactly match an account nm (case-sensitive)
    - categoryName: Must exactly match a category nm (case-sensitive)
    - sort: Integer between 0 and 999999
    - auto: Boolean value (true/false)
    - schedule: REQUIRED field - every item must have a schedule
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
  # Icon names must be one of these exact values (case-sensitive)
  - Armchair, Baby, Badge, BedDouble, Beer, Bike, Binary, BookOpen, Bot
  - Briefcase, Building, Building2, Bus, Cake, Calendar, Car, CarTaxiFront, Cat
  - ChartBar, CircleParking, CirclePlay, Coffee, CreditCard, Diamond, Dog
  - DollarSign, Droplet, Dumbbell, Eye, FileCheck, FileText, Film, Fish
  - Flower2, FolderKanban, Fuel, Gamepad2, Gift, GraduationCap, GripHorizontal
  - Handshake, Heart, House, Key, Landmark, Lock, Luggage, Monitor, Music
  - PartyPopper, PawPrint, PenTool, Phone, PiggyBank, Pill, Pizza, Plane
  - Rabbit, Receipt, Scissors, Shield, ShieldCheck, Shirt, ShoppingCart
  - Smile, Sparkles, SprayCan, Squirrel, Stethoscope, Target, Tent
  - TrainFront, Trash2, Trees, TrendingUp, Trophy, Turtle, Tv, Umbrella
  - Users, UtensilsCrossed, Vault, Wallet, Wifi, Wrench, Zap

EXAMPLE_STRUCTURE:
{
  "version": "1.0",
  "backupDate": "2024-01-15T10:30:00.000Z",
  "backupType": "complete",
  "budget": {
    "nm": "Personal Budget",
    "cur": "USD",
    "sort": 0,
  },
  "accounts": [
    {
      "nm": "Main Checking",
      "des": "Primary checking account",
      "sort": 0,
      "bal": 150000,
      "clr": "#4169E1",
      "bg": "#F0F8FF",
      "icn": "Wallet"
    }
  ],
  "categories": [
    {
      "typ": "I",
      "nm": "Income",
      "des": "Income sources",
      "sort": 0,
      "icn": "TrendingUp",
      "clr": "#00AA00",
      "bg": "#FF0044"
    },
    {
      "typ": "I",
      "nm": "Salary",
      "des": "Employment income",
      "sort": 1,
      "icn": "Briefcase",
      "clr": "#0066FF",
      "bg": "#FF6600",
      "par": "Income"
    },
    {
      "typ": "E",
      "nm": "Housing",
      "des": "Housing expenses",
      "sort": 2,
      "icn": "House",
      "clr": "#8800FF",
      "bg": "#FFD700"
    },
    {
      "typ": "E",
      "nm": "Rent/Mortgage",
      "des": "Monthly housing payment",
      "sort": 3,
      "icn": "Building",
      "clr": "#00CCFF",
      "bg": "#FF3300",
      "par": "Housing"
    },
    {
      "typ": "E",
      "nm": "Insurance",
      "des": "All insurance expenses",
      "sort": 4,
      "icn": "Shield",
      "clr": "#FF00AA",
      "bg": "#00FF44"
    },
    {
      "typ": "E",
      "nm": "Life Insurance",
      "des": "Life insurance premiums",
      "sort": 5,
      "icn": "Heart",
      "clr": "#FF3300",
      "bg": "#00CCFF",
      "par": "Insurance"
    }
  ],
  "items": [
    {
      "nm": "Monthly Salary",
      "des": "Regular paycheck",
      "accountName": "Main Checking",
      "categoryName": "Salary",
      "auto": true,
      "sort": 0,
      "schedule": {
        "amt": 500000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [15],
        "beg": "2024-01-15"
      }
    },
    {
      "nm": "Rent Payment",
      "des": "Monthly apartment rent",
      "accountName": "Main Checking",
      "categoryName": "Rent/Mortgage",
      "auto": true,
      "sort": 1,
      "schedule": {
        "amt": 150000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [1],
        "beg": "2024-01-01"
      }
    },
    {
      "nm": "Life Insurance",
      "des": "Monthly life insurance premium",
      "accountName": "Main Checking",
      "categoryName": "Life Insurance",
      "auto": true,
      "sort": 2,
      "bnk": "BANNER LIFE",
      "schedule": {
        "amt": 9791,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [20],
        "beg": "2024-01-20"
      }
    },
    {
      "nm": "Weekly Groceries",
      "des": "Grouped from multiple grocery stores",
      "accountName": "Main Checking",
      "categoryName": "Groceries",
      "auto": true,
      "trk": true,
      "sort": 3,
      "bnk": "GROCERY",
      "schedule": {
        "amt": 5000,
        "rep": true,
        "weekly": true,
        "evy": 1,
        "dys": [3],
        "beg": "2024-01-03"
      }
    }
  ]
}
`;

/**
 * Get the schema as a formatted string for inclusion in prompts
 */
export function getBackupSchemaPrompt(): string {
  return backupSchemaYAML;
}

/**
 * Get a concise version focusing on common mistakes
 */
export function getBackupSchemaReminders(): string {
  return `
CRITICAL REMINDERS FOR VALID JSON:
1. ONLY RECURRING TRANSACTIONS - no one-time purchases or irregular items
2. GROUP similar transactions (groceries, gas, dining) into single items
3. ALL schedules must have rep: true (recurring only)
4. ALL amounts in CENTS (multiply dollars by 100, use average for grouped)
5. ALL items MUST reference existing account/category NAMES (case-sensitive)
6. Use descriptive names: "Weekly Groceries" not "WALMART #1234"
7. Parent categories reference other category NAMES (not IDs)
8. Dates: "YYYY-MM-DD" or full ISO format with time
9. Category type must be EXACTLY "I" or "E" (case-sensitive)
10. NO extra fields allowed - strict validation enforced
11. Weekly: set weekly=true, provide dys array (1=Sunday...7=Saturday)
12. Monthly: set weekly=false, provide dts array (1-31 for days, 32 for "last day")
13. All names trimmed, max 50 chars, no whitespace-only
14. Schedule is REQUIRED for every item
15. FREQUENCY DETECTION: Count ACTUAL days between occurrences
    - ~7 days apart = WEEKLY (not bi-weekly!)
    - ~14 days apart = BI-WEEKLY
    - ~30 days apart = MONTHLY
16. ALL categories MUST have icn, clr, and bg fields (no exceptions)
17. Colors must be complementary: clr and bg should be opposite on color wheel
18. Set trk: true for grouped transactions, false/omit for single fixed payments
`;
}

/**
 * @deprecated Use getBackupSchemaPrompt() instead
 */
export const BACKUP_VALIDATION_SCHEMA_STRING = getBackupSchemaPrompt();
