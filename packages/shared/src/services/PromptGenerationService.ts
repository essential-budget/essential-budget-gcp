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
      { text: '#FFFFFF', background: '#8800FF', description: 'White on Purple' },
      { text: '#000000', background: '#FFD700', description: 'Black on Gold' },
      { text: '#FFFFFF', background: '#FF0044', description: 'White on Red' },
      { text: '#FFFFFF', background: '#4B0082', description: 'White on Indigo' },
      { text: '#FFFFFF', background: '#FF6600', description: 'White on Orange' },
      { text: '#000000', background: '#FFFF00', description: 'Black on Yellow' },
      { text: '#FFFFFF', background: '#FF00AA', description: 'White on Magenta' },
      { text: '#FFFFFF', background: '#6600CC', description: 'White on Violet' },
      { text: '#FFFFFF', background: '#FF1493', description: 'White on Deep Pink' },
      { text: '#000000', background: '#FFB300', description: 'Black on Amber' },
      { text: '#FFFFFF', background: '#1E90FF', description: 'White on Dodger Blue' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#00AA00', description: 'White on Green' },
      { text: '#000000', background: '#00FF00', description: 'Black on Lime' },
      { text: '#FFFFFF', background: '#228B22', description: 'White on Forest Green' },
      { text: '#000000', background: '#32CD32', description: 'Black on Lime Green' },
    ],
  },
  pastel: {
    name: 'Pastel',
    description: 'Soft colors with strong contrast',
    examples: [
      { text: '#2C3E50', background: '#FFE5E5', description: 'Dark on Soft Pink' },
      { text: '#1B4F72', background: '#E5F4FF', description: 'Navy on Soft Blue' },
      { text: '#7D3C98', background: '#F4E5FF', description: 'Purple on Lavender' },
      { text: '#B85450', background: '#FFF5E5', description: 'Rust on Cream' },
      { text: '#8B4513', background: '#FFE5CC', description: 'Brown on Peach' },
      { text: '#6C5B7B', background: '#FFE8F7', description: 'Plum on Pink' },
      { text: '#355C7D', background: '#FFF8DC', description: 'Blue on Cornsilk' },
      { text: '#8B4513', background: '#E5F2FF', description: 'Brown on Sky' },
      { text: '#FF6B6B', background: '#FFF0F5', description: 'Coral on Lavender Blush' },
      { text: '#4169E1', background: '#F0F8FF', description: 'Royal Blue on Alice Blue' },
    ],
    incomeColors: [
      { text: '#145A32', background: '#E8F8E8', description: 'Forest on Mint' },
      { text: '#2F4F4F', background: '#F0FFF0', description: 'Slate on Honeydew' },
      { text: '#006400', background: '#E0FFE0', description: 'Dark Green on Light Green' },
      { text: '#228B22', background: '#F5FFFA', description: 'Forest on Mint Cream' },
    ],
  },
  dark: {
    name: 'Dark',
    description: 'Deep, rich colors with light text',
    examples: [
      { text: '#FFFFFF', background: '#1A1A2E', description: 'White on Dark Blue' },
      { text: '#FFFFFF', background: '#16213E', description: 'White on Navy' },
      { text: '#FFD700', background: '#0F3460', description: 'Gold on Deep Blue' },
      { text: '#FF6B6B', background: '#1E1E1E', description: 'Coral on Black' },
      { text: '#FFE66D', background: '#4A0080', description: 'Yellow on Purple' },
      { text: '#9370DB', background: '#292929', description: 'Purple on Dark Gray' },
      { text: '#FF8C94', background: '#3E3E3E', description: 'Pink on Gray' },
      { text: '#FFA502', background: '#2F2F2F', description: 'Orange on Dark' },
      { text: '#87CEEB', background: '#1C1C1C', description: 'Sky Blue on Black' },
      { text: '#FF69B4', background: '#2B2B2B', description: 'Hot Pink on Dark' },
    ],
    incomeColors: [
      { text: '#00FF88', background: '#1A3A1A', description: 'Mint on Dark Green' },
      { text: '#90EE90', background: '#0D2818', description: 'Light Green on Dark Green' },
      { text: '#00FF00', background: '#1C3A1C', description: 'Lime on Forest' },
      { text: '#32CD32', background: '#0A1F0A', description: 'Lime Green on Deep Green' },
    ],
  },
  earth: {
    name: 'Earth Tones',
    description: 'Natural colors with strong contrast',
    examples: [
      { text: '#FFFFFF', background: '#8B4513', description: 'White on Saddle Brown' },
      { text: '#000000', background: '#DEB887', description: 'Black on Burlywood' },
      { text: '#FFFFFF', background: '#A0522D', description: 'White on Sienna' },
      { text: '#000000', background: '#F4A460', description: 'Black on Sandy' },
      { text: '#FFFFFF', background: '#704214', description: 'White on Sepia' },
      { text: '#000000', background: '#D2B48C', description: 'Black on Tan' },
      { text: '#FFFFFF', background: '#8B7355', description: 'White on Wheat Brown' },
      { text: '#FFFFFF', background: '#6B4423', description: 'White on Umber' },
      { text: '#000000', background: '#FFDEAD', description: 'Black on Navajo' },
      { text: '#FFFFFF', background: '#CD853F', description: 'White on Peru' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#556B2F', description: 'White on Olive' },
      { text: '#FFFFFF', background: '#6B8E23', description: 'White on Olive Drab' },
      { text: '#000000', background: '#9ACD32', description: 'Black on Yellow Green' },
      { text: '#FFFFFF', background: '#228B22', description: 'White on Forest Green' },
    ],
  },
  ocean: {
    name: 'Ocean',
    description: 'Marine colors with high contrast',
    examples: [
      { text: '#FFFFFF', background: '#006994', description: 'White on Ocean Blue' },
      { text: '#FFFFFF', background: '#0077BE', description: 'White on Sea Blue' },
      { text: '#000000', background: '#87CEEB', description: 'Black on Sky Blue' },
      { text: '#FFFFFF', background: '#4682B4', description: 'White on Steel Blue' },
      { text: '#000000', background: '#B0C4DE', description: 'Black on Light Steel Blue' },
      { text: '#FFFFFF', background: '#4169E1', description: 'White on Royal Blue' },
      { text: '#000000', background: '#ADD8E6', description: 'Black on Light Blue' },
      { text: '#FFFFFF', background: '#000080', description: 'White on Navy Blue' },
      { text: '#FFFFFF', background: '#191970', description: 'White on Midnight Blue' },
      { text: '#FFFFFF', background: '#483D8B', description: 'White on Dark Slate Blue' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#2E8B57', description: 'White on Sea Green' },
      { text: '#FFFFFF', background: '#3CB371', description: 'White on Medium Sea Green' },
      { text: '#000000', background: '#20B2AA', description: 'Black on Light Sea Green' },
      { text: '#FFFFFF', background: '#006400', description: 'White on Dark Green' },
    ],
  },
  sunset: {
    name: 'Sunset',
    description: 'Warm sunset colors with high contrast',
    examples: [
      { text: '#FFFFFF', background: '#FF6B35', description: 'White on Sunset Orange' },
      { text: '#000000', background: '#FFD23F', description: 'Black on Golden' },
      { text: '#FFFFFF', background: '#F77F00', description: 'White on Tangerine' },
      { text: '#FFFFFF', background: '#D62828', description: 'White on Crimson' },
      { text: '#000000', background: '#FCBF49', description: 'Black on Honey' },
      { text: '#FFFFFF', background: '#F48C06', description: 'White on Amber' },
      { text: '#FFFFFF', background: '#E63946', description: 'White on Red' },
      { text: '#000000', background: '#FFB700', description: 'Black on Gold' },
      { text: '#FFFFFF', background: '#FB5607', description: 'White on Orange Red' },
      { text: '#FFFFFF', background: '#8B008B', description: 'White on Dark Magenta' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#228B22', description: 'White on Forest Green' },
      { text: '#000000', background: '#90EE90', description: 'Black on Light Green' },
      { text: '#FFFFFF', background: '#008000', description: 'White on Green' },
      { text: '#000000', background: '#ADFF2F', description: 'Black on Green Yellow' },
    ],
  },
};

export interface FileSection {
  fileName: string;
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
    .map((ex) => `  * ${ex.description}: text ${ex.text} with background ${ex.background}`)
    .join('\n');

  const expenseExamples = expenseColors
    .map((ex) => `  * ${ex.description}: text ${ex.text} with background ${ex.background}`)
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

GENERAL RULES:
- Ensure high contrast between text (clr) and background (bg)
- Each category must have a unique color combination
- Income = Green colors only
- Expenses = Any color EXCEPT green`;
}

function getBackupSchemaPrompt(): string {
  return `JSON Schema Requirements:
- Root must have: version, backupDate, backupType, budget, accounts, categories, items
- All amounts in cents (integers)
- All dates in ISO format (YYYY-MM-DD or full ISO)
- Category types: "I" (Income) or "E" (Expense)
- All categories need: typ, nm, icn, clr, bg
- Items need: nm, accountName, categoryName, auto, sort, schedule
- Schedule needs: amt, rep (must be true), weekly, evy, and either dys or dts`;
}

function getBackupSchemaReminders(): string {
  return `CRITICAL REMINDERS:
- Use "accountName" field (not "acctId") - must match account.nm exactly
- Use "categoryName" field (not "catId") - must match category.nm exactly
- Schedule is a NESTED object inside item, not separate fields
- All amounts are INTEGERS in cents (multiply dollars by 100)
- All dates are STRINGS in ISO format
- rep: true for all items (only recurring transactions)
- weekly: true for weekly/biweekly, false for monthly
- evy: number of weeks/months between occurrences
- Use dys array for weekly schedules (1-7 for days)
- Use dts array for monthly schedules (1-31 for dates)`;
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
    fileSections: FileSection[]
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
      accountsInstruction = `${fileSections.length} account${fileSections.length > 1 ? 's' : ''}: ${accountsList}`;

      transactionSections = '\n\n🚨 CRITICAL ACCOUNT INFORMATION 🚨\n';
      transactionSections += `You MUST create EXACTLY ${fileSections.length} account(s) with these EXACT names:\n`;
      fileSections.forEach(({ accountName }, index) => {
        transactionSections += `  ${index + 1}. "${accountName}"\n`;
      });
      transactionSections += '\nDO NOT create any other accounts. DO NOT change these names.\n';
      transactionSections += `${'='.repeat(50)}\n\n`;
      transactionSections += 'Transactions to analyze:\n';
      transactionSections += `${'='.repeat(50)}\n\n`;

      fileSections.forEach(({ fileName, accountName, content }, index) => {
        transactionSections += `FILE ${index + 1}: ${fileName}\n`;
        transactionSections += `ACCOUNT NAME (USE EXACTLY): "${accountName}"\n`;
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

Items MUST have these field names (NOT abbreviated):
- "accountName" (NOT "catId" or "accId")
- "categoryName" (NOT "catId")
- "schedule" as a NESTED OBJECT containing amt, rep, weekly, etc.
- "trk" (optional) for tracking actual spending

Example item structures:

🚨 CRITICAL EXAMPLES - PAY ATTENTION TO "trk" FIELD:

1️⃣ Fixed payment (NO "trk" field - omit entirely):
{
  "nm": "Bi-weekly Paycheck",
  "accountName": "Main Checking",    // ← MUST be "accountName"
  "categoryName": "Salary",          // ← MUST be "categoryName"
  "auto": true,
  // ⚠️ NO "trk" field for fixed payments - OMIT IT COMPLETELY
  "sort": 0,
  "schedule": {                      // ← MUST be nested object
    "amt": 324500,
    "rep": true,
    "weekly": true,
    "evy": 2,
    "dys": [6],
    "beg": "2024-01-01"
  }
}

2️⃣ Variable spending - GROCERIES (MUST have "trk": true):
{
  "nm": "Groceries",
  "accountName": "Main Checking",
  "categoryName": "Groceries",
  "auto": false,
  "trk": true,                       // ← REQUIRED for groceries!
  "sort": 10,
  "schedule": {
    "amt": 50000,                    // $500 budget
    "rep": true,
    "weekly": false,
    "evy": 1,
    "dts": [1],
    "beg": "2024-01-01"
  }
}

3️⃣ Variable spending - GAS (MUST have "trk": true):
{
  "nm": "Gas",
  "accountName": "Main Checking",
  "categoryName": "Transportation",
  "auto": false,
  "trk": true,                       // ← REQUIRED for gas!
  "sort": 11,
  "schedule": {
    "amt": 20000,                    // $200 budget
    "rep": true,
    "weekly": false,
    "evy": 1,
    "dts": [1],
    "beg": "2024-01-01"
  }
}

=== ZOD SCHEMA YOUR OUTPUT MUST VALIDATE AGAINST ===
${getBackupSchemaPrompt()}

=== CRITICAL REMINDERS ===
${getBackupSchemaReminders()}

🚨 CRITICAL ACCOUNT CREATION RULES 🚨:
- You MUST create EXACTLY ${fileSections?.length || 1} account(s) - no more, no less
- Account names MUST BE EXACTLY: ${accountsList}
- DO NOT create accounts with ANY other names
- DO NOT modify, abbreviate, or change these account names in ANY way
- Each account in your JSON output MUST have "nm" field matching one of: ${accountsList}
- If you create accounts with different names, YOUR OUTPUT WILL BE REJECTED

REQUIRED ROOT STRUCTURE:
{
  "version": "1.0.0",
  "backupDate": "${currentDate}T00:00:00.000Z",
  "backupType": "complete",
  "budget": {
    "nm": "${budgetName}",
    "cur": "${currency}",
    "sort": 0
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
  - bal: Starting balance in minor units/cents (calculate from most recent transaction if possible)
  - icn: Choose an appropriate icon (e.g., "CreditCard", "Cash", "Wallet")
  - sort: Order number (0 for first account, 1 for second, etc.)
- Income category (typ="I", nm="Income") with subcategories like "Salary", "Freelance" if multiple income sources detected
- Top-level expense categories (typ="E"): Housing, Transportation, Food, Entertainment, Healthcare, Shopping

CATEGORY REQUIREMENTS - ALL CATEGORIES MUST HAVE:
- icn: Icon from valid_icons list (contextually relevant)
- clr: Text color as 6-digit hex
- bg: Background color as 6-digit hex (complementary to clr)

${colorInstructions}

REQUIRED CATEGORIES & SUBCATEGORIES:
- Create a separate top-level "Insurance" category (typ="E") for ALL insurance types
- Top-level categories: Housing, Transportation, Food, Entertainment, Healthcare, Shopping, Insurance, Financial, Services
- Subcategories (use "par" field to reference parent category name):
  * Under "Housing": "Rent/Mortgage", "Utilities", "Maintenance"
  * Under "Transportation": "Gas", "Car Payment", "Maintenance", "Public Transit"
  * Under "Food": "Groceries", "Dining Out", "Coffee"
  * Under "Entertainment": "Streaming Services", "Movies", "Hobbies"
  * Under "Shopping": "Clothing", "Electronics", "General"
  * Under "Healthcare": "Medical Care", "Medications", "Health Services"
  * Under "Insurance": "Life Insurance", "Auto Insurance", "Home/Renters Insurance", "Health Insurance"
  * Under "Financial": "Loans", "Credit Cards", "Banking Fees", "Transfers"
  * Under "Services": "Subscriptions", "Professional Services", "Personal Services"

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

=== OUTPUT FORMAT ===
Return ONLY valid JSON. No text, no backticks, no explanations.

=== FINAL VERIFICATION CHECKLIST ===
Before outputting your JSON, verify EVERY item below:

✓ Schema Compliance:
  - All amounts are integers in cents (multiply dollars by 100)
  - All dates are ISO format strings (YYYY-MM-DD or full ISO)
  - All required fields are present (nm, typ, icn, clr, bg for categories)
  - All schedules have "amt" field and appropriate schedule fields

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

=== CRITICAL: FINAL REVIEW ===
Before outputting your JSON, carefully review and verify that:
1. Your JSON validates against ALL rules in the Zod schema documentation provided above
2. Your JSON is syntactically valid and would pass JSON.parse() without errors
3. Every single validation rule and requirement has been followed
4. EVERY item's "des" field includes reasoning about how the schedule was determined
5. 🚨 ACCOUNT NAMES: Verify you have EXACTLY ${fileSections?.length || 1} account(s) with names: ${accountsList}
6. 🚨 BUDGET NAME: Verify budget.nm is EXACTLY "${budgetName}"
7. 🚨 CURRENCY: Verify budget.cur is EXACTLY "${currency}"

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
    budgetCurrency?: string
  ): string {
    const sectionsText = accountSections.map(section => `
ACCOUNT: ${section.accountName}
=================================

UPCOMING SCHEDULED ITEMS FOR THIS ACCOUNT:
${section.scheduledItems.length > 0
  ? section.scheduledItems.map((item: any, index: number) =>
      `${index + 1}. ${item.itemName || item.nm || 'Unknown'} - Amount: $${((item.amount || item.amt || 0) / 100).toFixed(2)} - Date: ${item.date} - ItemID: ${item.itemId} - Position: ${item.pos}${item.trk ? ' - TRACKS SPENDING (trk=true)' : ''}${item.frequency ? ` - Frequency: ${item.frequency}` : ''}${item.periodStart && item.periodEnd ? ` - Period: ${item.periodStart} to ${item.periodEnd}` : ''}`
    ).join('\n')
  : 'No scheduled items found for this account'}

BANK TRANSACTIONS FOR ${section.accountName}:
File: ${section.fileName}
${section.content}
`).join('\n\n');

    const exampleStructure = accountSections.length > 1
      ? `,\n  ${accountSections.slice(1).map(s => `"${s.accountName}": []`).join(',\n  ')}`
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
    ]${exampleStructure ? `,
    ${accountSections.slice(1).map(s => `"${s.accountName}": []`).join(',\n    ')}` : ''}
  }
}

IMPORTANT: Use the exact hash value from the Hash column in the transaction data, not a concatenated string.

REMINDERS:
• Tracking items: include ALL qualifying transactions in period
• Fixed items: ONE match per occurrence
• High confidence only - empty arrays OK
• No separate "transactions" array${budgetCurrency ? `

CURRENCY VALIDATION:
- This budget uses ${budgetCurrency} currency
- If the transactions appear to use a different currency (e.g., different currency symbols, € instead of $, £ instead of $, or amounts that suggest a different currency), return an error:
{
  "error": "Currency mismatch: Transactions appear to be in [DETECTED_CURRENCY] but budget is configured for ${budgetCurrency}"
}` : ''}`;
  }

  /**
   * Generate error correction prompt for validation failures
   */
  static generateErrorCorrectionPrompt(
    validationErrors: string[]
  ): string {
    return `The budget JSON you generated has some validation errors. Please fix these issues and generate a corrected version:

${validationErrors.map((err, i) => `${i + 1}. ${err}`).join('\n')}

Please generate the complete corrected JSON object that validates against the schema.`;
  }

  /**
   * Generate a refinement prompt for improving AI results
   */
  static generateRefinementPrompt(
    originalResponse: string,
    refinementInstructions: string
  ): string {
    return `Please refine the following budget based on these additional instructions:

ORIGINAL BUDGET:
${originalResponse}

REFINEMENT INSTRUCTIONS:
${refinementInstructions}

Generate the complete updated budget JSON maintaining the same structure.`;
  }
}
