import { BackupSchema, type Backup } from '@my-eb-app/shared/schemas';
import {
  getBackupSchemaPrompt,
  getBackupSchemaReminders,
} from '@/services/BackupValidationSchemaString';
import { DateUtils } from '@/core/utils/DateUtils';

// Color theme options for budget generation
export type ColorTheme =
  | 'vibrant'
  | 'pastel'
  | 'dark'
  | 'earth'
  | 'ocean'
  | 'sunset';

export interface ColorThemeConfig {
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
    name: 'Earth Tones',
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

// Simplified format for UI review (converted from full backup format)
export interface SuggestedBudgetItem {
  name: string;
  bankStatementName: string;
  amount: number;
  isIncome: boolean;
  category: string;
  frequency: 'once' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
  startDate: string;
  confidence: number;
}

export interface TransactionMatch {
  itemEvent: {
    itemId: string;
    itemName: string;
    bnk?: string;
    amount: number;
    date: string;
  };
  transaction: {
    date: string;
    description: string;
    amount: number;
    index: number;
  };
  confidence: number;
  matchType: 'exact_name' | 'bank_name' | 'amount_date' | 'fuzzy';
}

export class TransactionAnalysisService {
  private static instance: TransactionAnalysisService;

  static getInstance(): TransactionAnalysisService {
    if (!TransactionAnalysisService.instance) {
      TransactionAnalysisService.instance = new TransactionAnalysisService();
    }
    return TransactionAnalysisService.instance;
  }

  private getColorThemeInstructions(theme: ColorTheme = 'vibrant'): string {
    const themeConfig = COLOR_THEMES[theme];

    // Separate income and expense colors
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

GENERAL RULES:
- Ensure high contrast between text (clr) and background (bg)
- Each category must have a unique color combination
- Income = Green colors only
- Expenses = Any color EXCEPT green`;
  }

  generateAnalysisPrompt(
    transactionText: string,
    colorTheme: ColorTheme = 'vibrant',
    budgetName: string = 'Monthly Budget',
    budgetCurrency: string = 'USD',
    accountInfo?: Array<{
      fileName: string;
      accountName: string;
      content?: string;
    }>,
  ): string {
    const currentDate = DateUtils.toDateAtNoonUTC(new Date())
      .toISOString()
      .split('T')[0];
    const colorInstructions = this.getColorThemeInstructions(colorTheme);
    const themeConfig = COLOR_THEMES[colorTheme];

    // Build transaction sections with clear headers for each file
    let transactionSections = '';
    let accountsList = '"Main Checking"';
    let accountsInstruction = '1 account: "Main Checking"';
    let accountNamesArray: string[] = ['Main Checking']; // Track account names for validation

    if (accountInfo && accountInfo.length > 0) {
      // Build account list
      accountNamesArray = accountInfo.map((a) => a.accountName);
      accountsList = accountNamesArray.map((name) => `"${name}"`).join(', ');
      accountsInstruction = `${accountInfo.length} account${accountInfo.length > 1 ? 's' : ''}: ${accountsList}`;

      // Build transaction sections with headers
      transactionSections = '\n\n🚨 CRITICAL ACCOUNT INFORMATION 🚨\n';
      transactionSections += `You MUST create EXACTLY ${accountInfo.length} account(s) with these EXACT names:\n`;
      accountInfo.forEach(({ accountName }, index) => {
        transactionSections += `  ${index + 1}. "${accountName}"\n`;
      });
      transactionSections +=
        '\nDO NOT create any other accounts. DO NOT change these names.\n';
      transactionSections += `${'='.repeat(50)}\n\n`;
      transactionSections += 'Transactions to analyze:\n';
      transactionSections += `${'='.repeat(50)}\n\n`;

      accountInfo.forEach(({ fileName, accountName, content }, index) => {
        transactionSections += `FILE ${index + 1}: ${fileName}\n`;
        transactionSections += `ACCOUNT NAME (USE EXACTLY): "${accountName}"\n`;
        transactionSections += `⚠️ USE THE EXACT NAME "${accountName}" IN YOUR JSON OUTPUT ⚠️\n`;
        transactionSections += `${'-'.repeat(40)}\n`;
        transactionSections += `${content || transactionText}\n`;
        transactionSections += `${'='.repeat(50)}\n\n`;
      });
    } else {
      // Fallback to original format if no account info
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
- You MUST create EXACTLY ${accountInfo?.length || 1} account(s) - no more, no less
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
    "cur": "${budgetCurrency}",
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

✓ Description and Bank Name Fields:
  - NO brand names in "des" field (generic descriptions only)
  - ALL items have "bnk" field populated with merchant/vendor identifiers
  - Amounts averaged across multiple occurrences

✓ Category Structure:
  - Income category with appropriate subcategories if multiple income sources
  - All required expense categories created (Housing, Transportation, etc.)
  - Proper parent-child relationships using "par" field
  - Insurance as separate top-level category for ALL insurance types

=== CRITICAL: FINAL REVIEW ===
Before outputting your JSON, carefully review and verify that:
1. Your JSON validates against ALL rules in the Zod schema documentation provided above
2. Your JSON is syntactically valid and would pass JSON.parse() without errors
3. Every single validation rule and requirement has been followed
4. EVERY item's "des" field includes reasoning about how the schedule was determined
5. Credit card/loan payments with multiple transactions are averaged into ONE monthly item
6. 🚨 ACCOUNT NAMES: Verify you have EXACTLY ${accountInfo?.length || 1} account(s) with names: ${accountsList}
7. 🚨 BUDGET NAME: Verify budget.nm is EXACTLY "${budgetName}"
8. 🚨 CURRENCY: Verify budget.cur is EXACTLY "${budgetCurrency}"

If ANY verification fails, fix the issue before outputting the JSON.

The response must be valid JSON that can be directly parsed by JSON.parse().`;
  }

  validateAIResponse(
    response: string,
    expectedAccountNames?: string[],
    expectedBudgetName?: string,
    expectedCurrency?: string,
  ): {
    data: Backup | null;
    errors?: string[];
  } {
    try {
      // Extract JSON from response that may contain text before/after
      let cleanedResponse = response.trim();

      // Remove any markdown code blocks
      const backtickRegex = /```(?:json)?\s*([\s\S]*?)```/;
      const backtickMatch = cleanedResponse.match(backtickRegex);
      if (backtickMatch) {
        cleanedResponse = backtickMatch[1].trim();
      }

      // If there's text before the JSON, find where the JSON starts
      const jsonStartIndex = cleanedResponse.indexOf('{');
      if (jsonStartIndex > 0) {
        // Find the matching closing brace
        let braceCount = 0;
        let jsonEndIndex = -1;
        for (let i = jsonStartIndex; i < cleanedResponse.length; i++) {
          if (cleanedResponse[i] === '{') braceCount++;
          if (cleanedResponse[i] === '}') braceCount--;
          if (braceCount === 0) {
            jsonEndIndex = i;
            break;
          }
        }
        if (jsonEndIndex !== -1) {
          cleanedResponse = cleanedResponse.substring(
            jsonStartIndex,
            jsonEndIndex + 1,
          );
        }
      }

      const parsed = JSON.parse(cleanedResponse);

      // Validate using the backup data schema
      const result = BackupSchema.safeParse(parsed);

      if (!result.success) {
        console.error('AI response validation failed:', result.error.issues);

        // Format errors for user display
        const errors = result.error.issues.map((issue) => {
          const path = issue.path.join(' > ');
          let message = issue.message;

          // Add more helpful context for common errors
          if (
            issue.message ===
            'Start date must match one of the selected days/dates for recurring schedules'
          ) {
            message +=
              '. Check that beg date day-of-week matches dys array for weekly, or day-of-month matches dts array for monthly.';
          }

          return path ? `${path}: ${message}` : message;
        });

        return { data: null, errors };
      }

      // Don't correct dates here - let the restore service handle it
      // This ensures consistency with direct restore feature
      // The BackupRestoreService.executeRestore will apply date corrections

      // Validate and correct budget name and currency if needed
      const validatedData = result.data;

      // Check and correct budget name
      if (
        expectedBudgetName &&
        validatedData.budget.nm !== expectedBudgetName
      ) {
        console.log(
          `Correcting budget name from "${validatedData.budget.nm}" to "${expectedBudgetName}"`,
        );
        validatedData.budget.nm = expectedBudgetName;
      }

      // Check and correct currency
      if (expectedCurrency && validatedData.budget.cur !== expectedCurrency) {
        console.log(
          `Correcting currency from "${validatedData.budget.cur}" to "${expectedCurrency}"`,
        );
        validatedData.budget.cur = expectedCurrency;
      }

      // Validate account names match what was expected (but don't correct - AI must get this right)
      if (expectedAccountNames && expectedAccountNames.length > 0) {
        const validationErrors: string[] = [];

        // Check if we have the right number of accounts
        if (validatedData.accounts.length !== expectedAccountNames.length) {
          validationErrors.push(
            `Expected ${expectedAccountNames.length} account(s) but AI created ${validatedData.accounts.length}. ` +
              `Expected accounts: ${expectedAccountNames.join(', ')}`,
          );
        }

        // Check if account names match exactly
        const aiAccountNames = validatedData.accounts.map((acc) => acc.nm);
        for (let i = 0; i < expectedAccountNames.length; i++) {
          if (i >= validatedData.accounts.length) {
            validationErrors.push(
              `Missing account ${i + 1}: Expected "${expectedAccountNames[i]}" but account was not created`,
            );
          } else if (validatedData.accounts[i].nm !== expectedAccountNames[i]) {
            validationErrors.push(
              `Account ${i + 1} name mismatch: Expected "${expectedAccountNames[i]}" but got "${validatedData.accounts[i].nm}"`,
            );
          }
        }

        // If there are extra accounts
        if (validatedData.accounts.length > expectedAccountNames.length) {
          const extraAccounts = aiAccountNames.slice(
            expectedAccountNames.length,
          );
          validationErrors.push(
            `AI created extra accounts that were not requested: ${extraAccounts.join(', ')}`,
          );
        }

        // If there are account validation errors, return them
        if (validationErrors.length > 0) {
          return {
            data: null,
            errors: [
              'ACCOUNT NAME VALIDATION FAILED:',
              ...validationErrors,
              '',
              'You MUST create accounts with the EXACT names provided because:',
              '- Each account name corresponds to a specific uploaded file',
              '- Transactions from each file must be associated with the correct account',
              '- Budget items must reference the correct accountName to track properly',
              '- You have the context of which transactions belong to which account',
              '',
              `Required account names that MUST be used exactly: ${expectedAccountNames.join(', ')}`,
              '',
              'Please regenerate the budget JSON with the correct account names.',
            ],
          };
        }
      }

      // Sort categories first by type (I before E), then by name
      validatedData.categories.sort((a, b) => {
        // First sort by type (I before E)
        if (a.typ !== b.typ) {
          return a.typ === 'I' ? -1 : 1;
        }
        // Then sort alphabetically by name
        return a.nm.localeCompare(b.nm);
      });

      // Assign sequential sort values to categories
      validatedData.categories.forEach((category, index) => {
        category.sort = index;
      });

      // Sort and fix item sort values
      // First, create a map of category names to their types
      const categoryTypeMap = new Map<string, string>();
      validatedData.categories.forEach((cat) => {
        categoryTypeMap.set(cat.nm, cat.typ);
      });

      // Sort items by:
      // 1. Category type (Income 'I' before Expense 'E')
      // 2. Category name (alphabetical)
      // 3. Item name (alphabetical)
      validatedData.items.sort((a, b) => {
        // Get category names from cat IDs
        const catA = validatedData.categories.find(c => c.nm === a.cat);
        const catB = validatedData.categories.find(c => c.nm === b.cat);
        const catNameA = catA?.nm || a.cat || '';
        const catNameB = catB?.nm || b.cat || '';
        const typeA = catA?.typ || 'E';
        const typeB = catB?.typ || 'E';

        // First sort by type (I before E)
        if (typeA !== typeB) {
          return typeA === 'I' ? -1 : 1;
        }

        // Then sort by category name
        if (catNameA !== catNameB) {
          return catNameA.localeCompare(catNameB);
        }

        // Finally sort by item name
        return a.nm.localeCompare(b.nm);
      });

      // Assign sequential sort values
      validatedData.items.forEach((item, index) => {
        item.sort = index;
      });

      console.log(
        '[TransactionAnalysisService] Items sorted and sort values assigned:',
        {
          totalItems: validatedData.items.length,
          incomeItems: validatedData.items.filter(
            (item) => {
              const cat = validatedData.categories.find(c => c.nm === item.cat);
              return cat?.typ === 'I';
            }
          ).length,
          expenseItems: validatedData.items.filter(
            (item) => {
              const cat = validatedData.categories.find(c => c.nm === item.cat);
              return cat?.typ === 'E';
            }
          ).length,
        },
      );

      // Handle duplicate item names across accounts
      this.handleDuplicateItemNames(validatedData);

      // Store the validated backup for later use
      this.lastValidatedBackup = validatedData;

      return { data: validatedData };
    } catch (error) {
      console.error('Failed to parse AI response:', error);
      return {
        data: null,
        errors: [
          `Failed to parse JSON: ${error instanceof Error ? error.message : 'Unknown error'}`,
        ],
      };
    }
  }

  // Store the last validated backup for access by other components
  private lastValidatedBackup: Backup | null = null;

  getLastValidatedBackup(): Backup | null {
    return this.lastValidatedBackup;
  }

  /**
   * Detects duplicate item names across different accounts and suffixes them with account names.
   * For example, if there are two "Groceries" items in different accounts, they become:
   * "Groceries - Chase Checking" and "Groceries - Wells Fargo Checking"
   */
  private handleDuplicateItemNames(validatedData: Backup): void {
    // Create a map to track item names and their occurrences across accounts
    const itemNameOccurrences = new Map<string, Array<{ item: any; accountName: string }>>();

    // Build a map of account IDs to account names for quick lookup
    const accountMap = new Map<string, string>();
    validatedData.accounts.forEach(account => {
      accountMap.set(account.nm, account.nm); // Using nm as both key and value since items reference by accountName
    });

    // Track all items and their associated accounts
    validatedData.items.forEach(item => {
      const itemName = item.nm;
      // Find account name from act ID
      const account = validatedData.accounts.find(a => a.nm === item.act);
      const accountName = account?.nm || item.act || 'Unknown Account';

      if (!itemNameOccurrences.has(itemName)) {
        itemNameOccurrences.set(itemName, []);
      }

      itemNameOccurrences.get(itemName)!.push({ item, accountName });
    });

    // Find and rename duplicates
    itemNameOccurrences.forEach((occurrences, originalName) => {
      // Only process if there are duplicates across different accounts
      if (occurrences.length > 1) {
        // Check if they are in different accounts
        const uniqueAccounts = new Set(occurrences.map(o => o.accountName));

        // If items with the same name exist in different accounts, suffix them
        if (uniqueAccounts.size > 1) {
          console.log(`[TransactionAnalysisService] Found duplicate item name "${originalName}" across ${uniqueAccounts.size} accounts`);

          occurrences.forEach(({ item, accountName }) => {
            const newName = `${originalName} - ${accountName}`;
            console.log(`  Renaming: "${item.nm}" → "${newName}"`);
            item.nm = newName;
          });
        }
      }
    });
  }

  generateCopyPromptInstructions(): string {
    return `To analyze your bank transactions:

1. Copy your transactions from your online banking or statement
2. The AI will analyze them and suggest recurring budget items
3. You can then review and customize the suggestions

Supported formats:
- Copy/paste from online banking
- CSV data
- Any text format with dates, descriptions, and amounts`;
  }

  generateMatchingPrompt(transactionText: string, itemEvents: any[]): string {
    return `Match bank transactions with expected budget item events.

You will receive:
1. Bank transactions copied from a bank statement
2. Expected item events from the last month with their details (including trk field for tracking items)

Your task is to intelligently match bank transactions to the expected events based on:
- Bank name (bnk) contains the consistent/repeating part of merchant names
- The bnk field should be found within the transaction description (highest priority)
- Item name (nm) matching transaction description
- Date proximity (within 40% of expected interval)
- Amount similarity (within 50% tolerance)

Bank Transactions:
${transactionText}

Expected Item Events (Last Month):
${JSON.stringify(itemEvents, null, 2)}

Matching Rules:
1. BANK NAME (bnk): If event's bnk field is found within transaction description = 95% confidence
   - bnk contains the stable/repeating part of merchant names (e.g., "STREAMFLIX.COM")
   - Transaction may have additional variable text (e.g., "STREAMFLIX.COM 01/15 REF#1234")
2. NAME + DATE: If item name appears in transaction AND date within 40% of interval = 85% confidence
3. AMOUNT + DATE: If amounts within 50% AND dates within proximity = 70% confidence
4. FUZZY: Partial name matches = 60% confidence

IMPORTANT - Tracking Items (trk=true):
- Items with trk=true accumulate multiple transactions toward their budget
- For these items (like Groceries, Gas, Dining), match ALL relevant transactions
- Multiple transactions can and should match the same tracking item
- Example: If "Groceries" has trk=true, match ALL grocery store transactions to it

Return ONLY a JSON array of matches:
[
  {
    "itemEvent": {
      "itemId": "abc123",
      "itemName": "Streaming Service",
      "bnk": "STREAMFLIX.COM",
      "amount": 15.99,
      "date": "2025-01-15",
      "trk": false
    },
    "transaction": {
      "date": "01/15/2025",
      "description": "STREAMFLIX.COM 01/15",
      "amount": 15.99,
      "index": 0
    },
    "confidence": 95,
    "matchType": "bank_name"
  }
]

Return ONLY valid JSON, no explanations or markdown.`;
  }

  validateMatchingResponse(response: string): TransactionMatch[] | null {
    try {
      const cleanedResponse = response
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/gi, '')
        .trim();

      const parsed = JSON.parse(cleanedResponse);

      if (!Array.isArray(parsed)) {
        console.error('AI response is not an array');
        return null;
      }

      const validated: TransactionMatch[] = [];

      for (const item of parsed) {
        if (this.isValidMatch(item)) {
          validated.push({
            itemEvent: {
              itemId: String(item.itemEvent.itemId),
              itemName: String(item.itemEvent.itemName),
              bnk: item.itemEvent.bnk ? String(item.itemEvent.bnk) : undefined,
              amount: Number(item.itemEvent.amount),
              date: String(item.itemEvent.date),
            },
            transaction: {
              date: String(item.transaction.date),
              description: String(item.transaction.description),
              amount: Number(item.transaction.amount),
              index: Number(item.transaction.index),
            },
            confidence: Math.min(
              100,
              Math.max(0, Number(item.confidence) || 50),
            ),
            matchType: this.validateMatchType(item.matchType),
          });
        }
      }

      return validated.length > 0 ? validated : null;
    } catch (error) {
      console.error('Failed to parse AI matching response:', error);
      return null;
    }
  }

  private isValidMatch(item: any): boolean {
    return (
      item &&
      typeof item === 'object' &&
      item.itemEvent &&
      typeof item.itemEvent === 'object' &&
      item.transaction &&
      typeof item.transaction === 'object' &&
      typeof item.confidence === 'number' &&
      typeof item.matchType === 'string'
    );
  }

  private validateMatchType(
    type: any,
  ): 'exact_name' | 'bank_name' | 'amount_date' | 'fuzzy' {
    const valid = ['exact_name', 'bank_name', 'amount_date', 'fuzzy'];
    const matchType = String(type).toLowerCase();
    return valid.includes(matchType) ? (matchType as any) : 'fuzzy';
  }
}
