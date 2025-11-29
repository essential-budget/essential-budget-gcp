/**
 * Prompt Generation Service
 *
 * Generates efficient, clear prompts for AI budget creation.
 * Optimized for compatibility across AI providers (Claude, Gemini, etc.)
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
  }>;
  incomeColors: Array<{
    text: string;
    background: string;
  }>;
}

export const COLOR_THEMES: Record<ColorTheme, ColorThemeConfig> = {
  vibrant: {
    name: 'Vibrant',
    description: 'Bright, high-contrast colors',
    examples: [
      { text: '#FFFFFF', background: '#0066FF' },
      { text: '#FFFFFF', background: '#8800FF' },
      { text: '#000000', background: '#FFD700' },
      { text: '#FFFFFF', background: '#FF0044' },
      { text: '#FFFFFF', background: '#FF6600' },
      { text: '#FFFFFF', background: '#4B0082' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#00AA00' },
      { text: '#FFFFFF', background: '#228B22' },
    ],
  },
  pastel: {
    name: 'Pastel',
    description: 'Soft colors with contrast',
    examples: [
      { text: '#2C3E50', background: '#FFE5E5' },
      { text: '#1B4F72', background: '#E5F4FF' },
      { text: '#7D3C98', background: '#F4E5FF' },
      { text: '#B85450', background: '#FFF5E5' },
      { text: '#8B4513', background: '#FFE5CC' },
      { text: '#355C7D', background: '#FFF8DC' },
    ],
    incomeColors: [
      { text: '#145A32', background: '#E8F8E8' },
      { text: '#006400', background: '#E0FFE0' },
    ],
  },
  dark: {
    name: 'Dark',
    description: 'Deep colors with light text',
    examples: [
      { text: '#FFFFFF', background: '#1A1A2E' },
      { text: '#FFFFFF', background: '#16213E' },
      { text: '#FFD700', background: '#0F3460' },
      { text: '#FF6B6B', background: '#1E1E1E' },
      { text: '#FFE66D', background: '#4A0080' },
      { text: '#FFA502', background: '#2F2F2F' },
    ],
    incomeColors: [
      { text: '#00FF88', background: '#1A3A1A' },
      { text: '#90EE90', background: '#0D2818' },
    ],
  },
  earth: {
    name: 'Earthy',
    description: 'Natural colors',
    examples: [
      { text: '#FFFFFF', background: '#8B4513' },
      { text: '#000000', background: '#DEB887' },
      { text: '#FFFFFF', background: '#A0522D' },
      { text: '#000000', background: '#F4A460' },
      { text: '#FFFFFF', background: '#704214' },
      { text: '#000000', background: '#D2B48C' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#556B2F' },
      { text: '#FFFFFF', background: '#6B8E23' },
    ],
  },
  ocean: {
    name: 'Ocean',
    description: 'Marine colors',
    examples: [
      { text: '#FFFFFF', background: '#006994' },
      { text: '#FFFFFF', background: '#0077BE' },
      { text: '#000000', background: '#87CEEB' },
      { text: '#FFFFFF', background: '#4682B4' },
      { text: '#FFFFFF', background: '#4169E1' },
      { text: '#FFFFFF', background: '#000080' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#2E8B57' },
      { text: '#FFFFFF', background: '#3CB371' },
    ],
  },
  sunset: {
    name: 'Sunset',
    description: 'Warm sunset colors',
    examples: [
      { text: '#FFFFFF', background: '#FF6B35' },
      { text: '#000000', background: '#FFD23F' },
      { text: '#FFFFFF', background: '#F77F00' },
      { text: '#FFFFFF', background: '#D62828' },
      { text: '#000000', background: '#FCBF49' },
      { text: '#FFFFFF', background: '#FB5607' },
    ],
    incomeColors: [
      { text: '#FFFFFF', background: '#228B22' },
      { text: '#FFFFFF', background: '#008000' },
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

// Compact valid icons list
const VALID_ICONS = [
  'Armchair',
  'Baby',
  'Badge',
  'BedDouble',
  'Beer',
  'Bike',
  'Binary',
  'BookOpen',
  'Bot',
  'Briefcase',
  'Building',
  'Building2',
  'Bus',
  'Cake',
  'Calendar',
  'Car',
  'CarTaxiFront',
  'Cat',
  'ChartBar',
  'CircleParking',
  'CirclePlay',
  'Coffee',
  'CreditCard',
  'Diamond',
  'Dog',
  'DollarSign',
  'Droplet',
  'Dumbbell',
  'Eye',
  'FileCheck',
  'FileText',
  'Film',
  'Fish',
  'Flower2',
  'FolderKanban',
  'Fuel',
  'Gamepad2',
  'Gift',
  'GraduationCap',
  'GripHorizontal',
  'Handshake',
  'Heart',
  'House',
  'Key',
  'Landmark',
  'Lock',
  'Luggage',
  'Monitor',
  'Music',
  'PartyPopper',
  'PawPrint',
  'PenTool',
  'Phone',
  'PiggyBank',
  'Pill',
  'Pizza',
  'Plane',
  'Rabbit',
  'Receipt',
  'Scissors',
  'Shield',
  'ShieldCheck',
  'Shirt',
  'ShoppingCart',
  'Smile',
  'Sparkles',
  'SprayCan',
  'Squirrel',
  'Stethoscope',
  'Target',
  'Tent',
  'TrainFront',
  'Trash2',
  'Trees',
  'TrendingUp',
  'Trophy',
  'Turtle',
  'Tv',
  'Umbrella',
  'Users',
  'UtensilsCrossed',
  'Vault',
  'Wallet',
  'Wifi',
  'Wrench',
  'Zap',
];

export class PromptGenerationService {
  /**
   * Get the expert financial analyst system context for budget creation.
   */
  static getBudgetCreationSystemContext(): string {
    return `You are an expert financial analyst. Your task is to analyze bank transactions and create a budget JSON.

KEY RULES:
- Accounts = ONLY checking/savings (liquid money). Credit cards, investments, loans are NOT accounts.
- Income (typ="I") = Money entering checking/savings
- Expense (typ="E") = Money leaving checking/savings (including credit card payments, investments, loans)
- Transfer (typ="T") = Money moving BETWEEN checking and savings only

Credit card payment = EXPENSE (money left your account)
Investment contribution = EXPENSE (money left your account)
Checking → Savings = TRANSFER (money stayed in your accounts)`;
  }

  /**
   * Generate budget prompt with expert context prepended.
   * Use for user-provided AI where system messages aren't available.
   */
  static generateBudgetPromptWithContext(
    transactionText: string,
    colorTheme: ColorTheme,
    budgetName: string,
    currency: string,
    fileSections: FileSection[],
  ): string {
    const systemContext = this.getBudgetCreationSystemContext();
    const userPrompt = this.generateBudgetPrompt(
      transactionText,
      colorTheme,
      budgetName,
      currency,
      fileSections,
    );

    return `${systemContext}

---

${userPrompt}`;
  }

  /**
   * Generate budget creation prompt from transaction data.
   * Optimized for clarity and cross-provider compatibility.
   */
  static generateBudgetPrompt(
    transactionText: string,
    colorTheme: ColorTheme,
    budgetName: string,
    currency: string,
    fileSections: FileSection[],
  ): string {
    const currentDate = new Date().toISOString().split('T')[0];
    const theme = COLOR_THEMES[colorTheme];

    // Build account names
    const accountNames =
      fileSections?.length > 0
        ? fileSections.map((f) => f.accountName)
        : ['Main Checking'];

    // Build transaction sections
    let transactionData = '';
    if (fileSections?.length > 0) {
      transactionData = fileSections
        .map(
          ({ accountName, content }, i) =>
            `=== ACCOUNT ${i + 1}: "${accountName}" ===\n${content || transactionText}`,
        )
        .join('\n\n');
    } else {
      transactionData = transactionText;
    }

    // Color examples (compact)
    const incomeColorEx = theme.incomeColors[0];
    const expenseColorExamples = theme.examples
      .slice(0, 4)
      .map((c) => `clr="${c.text}" bg="${c.background}"`)
      .join(', ');

    return `TASK: Analyze transactions and output a valid JSON budget with ONLY recurring transactions.

ACCOUNTS TO CREATE (use these exact names):
${accountNames.map((n, i) => `${i + 1}. "${n}"`).join('\n')}

TRANSACTIONS:
${transactionData}

=== OUTPUT SCHEMA ===

Field names are ABBREVIATED. Use exactly as shown:
- "nm" (name), "des" (description), "cur" (currency)
- "typ" (type: "I"=Income, "E"=Expense, "T"=Transfer)
- "icn" (icon), "clr" (text color), "bg" (background color)
- "act" (account name), "cat" (category name)
- "sch" (schedules array), "amt" (amount in CENTS)
- "rep" (recurring=true), "evy" (every N periods)
- "weekly" (true=weekly, false=monthly)
- "dys" (days of week 1-7, Sunday=1) - for weekly
- "dts" (days of month 1-31, or 32=last day) - for monthly
- "trk" (tracking mode for variable spending)
- "xfr" (transfer destination account) - only for transfers
- "par" (parent category name) - for subcategories
- "bnk" (bank statement pattern) - for transaction matching

VALID ICONS - USE ONLY THESE EXACT NAMES:
${VALID_ICONS.join(', ')}

ICON MAPPINGS (use the right side):
- Home/HomeIcon → House
- Utensils/Fork/Restaurant → UtensilsCrossed
- Money/Cash/Dollar → DollarSign
- Bank/Banking → Landmark
- Gas/Gasoline → Fuel
- Send/Transfer/Exchange/ArrowRight → PiggyBank (for transfers)
- Savings/Save → PiggyBank
- Card/Payment → CreditCard
- Medical/Health → Stethoscope or Heart
- Internet/Web → Wifi
- Electric/Power → Zap
- Water → Droplet
- Insurance/Protection → Shield
- Gym/Fitness → Dumbbell
- Entertainment/Fun → PartyPopper
- Streaming/Video → CirclePlay or Tv
- Shopping/Store → ShoppingCart
- Loan/Debt → CreditCard
- Investment/Stocks → TrendingUp

COLORS:
- Income categories: Use GREEN (clr="${incomeColorEx.text}" bg="${incomeColorEx.background}")
- Expense categories: NO green allowed. Use: ${expenseColorExamples}
- Transfer categories: Use blue/purple (clr="#FFFFFF" bg="#0066FF")
- Each category needs unique colors with high contrast

=== COMPLETE EXAMPLE ===

{
  "backupDate": "${currentDate}T00:00:00.000Z",
  "backupType": "complete",
  "budget": {
    "nm": "${budgetName}",
    "cur": "${currency}"
  },
  "accounts": [
    {
      "nm": "${accountNames[0]}",
      "des": "Primary account",
      "bal": 150000,
      "icn": "Wallet",
      "clr": "#0066FF",
      "bg": "#E5F4FF"
    }
  ],
  "categories": [
    {
      "typ": "I",
      "nm": "Income",
      "icn": "TrendingUp",
      "clr": "${incomeColorEx.text}",
      "bg": "${incomeColorEx.background}"
    },
    {
      "typ": "I",
      "nm": "Salary",
      "par": "Income",
      "icn": "Briefcase",
      "clr": "${incomeColorEx.text}",
      "bg": "${incomeColorEx.background}"
    },
    {
      "typ": "T",
      "nm": "Savings Transfer",
      "icn": "PiggyBank",
      "clr": "#FFFFFF",
      "bg": "#0066FF"
    },
    {
      "typ": "E",
      "nm": "Housing",
      "icn": "House",
      "clr": "${theme.examples[0].text}",
      "bg": "${theme.examples[0].background}"
    },
    {
      "typ": "E",
      "nm": "Rent/Mortgage",
      "par": "Housing",
      "icn": "Building",
      "clr": "${theme.examples[0].text}",
      "bg": "${theme.examples[0].background}"
    },
    {
      "typ": "E",
      "nm": "Utilities",
      "par": "Housing",
      "icn": "Zap",
      "clr": "${theme.examples[0].text}",
      "bg": "${theme.examples[0].background}"
    },
    {
      "typ": "E",
      "nm": "Food",
      "icn": "UtensilsCrossed",
      "clr": "${theme.examples[1].text}",
      "bg": "${theme.examples[1].background}"
    },
    {
      "typ": "E",
      "nm": "Groceries",
      "par": "Food",
      "icn": "ShoppingCart",
      "clr": "${theme.examples[1].text}",
      "bg": "${theme.examples[1].background}"
    },
    {
      "typ": "E",
      "nm": "Dining Out",
      "par": "Food",
      "icn": "Coffee",
      "clr": "${theme.examples[1].text}",
      "bg": "${theme.examples[1].background}"
    },
    {
      "typ": "E",
      "nm": "Transportation",
      "icn": "Car",
      "clr": "${theme.examples[2].text}",
      "bg": "${theme.examples[2].background}"
    },
    {
      "typ": "E",
      "nm": "Fuel",
      "par": "Transportation",
      "icn": "Fuel",
      "clr": "${theme.examples[2].text}",
      "bg": "${theme.examples[2].background}"
    },
    {
      "typ": "E",
      "nm": "Services",
      "icn": "Phone",
      "clr": "${theme.examples[3].text}",
      "bg": "${theme.examples[3].background}"
    },
    {
      "typ": "E",
      "nm": "Subscriptions",
      "par": "Services",
      "icn": "CirclePlay",
      "clr": "${theme.examples[3].text}",
      "bg": "${theme.examples[3].background}"
    },
    {
      "typ": "E",
      "nm": "Financial",
      "icn": "Landmark",
      "clr": "${theme.examples[4] ? theme.examples[4].text : theme.examples[0].text}",
      "bg": "${theme.examples[4] ? theme.examples[4].background : theme.examples[0].background}"
    },
    {
      "typ": "E",
      "nm": "Credit Cards",
      "par": "Financial",
      "icn": "CreditCard",
      "clr": "${theme.examples[4] ? theme.examples[4].text : theme.examples[0].text}",
      "bg": "${theme.examples[4] ? theme.examples[4].background : theme.examples[0].background}"
    }
  ],
  "items": [
    {
      "nm": "Monthly Paycheck",
      "act": "${accountNames[0]}",
      "cat": "Salary",
      "auto": true,
      "bnk": "DIRECT DEPOSIT ACME INC",
      "sch": [{
        "amt": 500000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [15]
      }]
    },
    {
      "nm": "Rent Payment",
      "des": "Monthly rent",
      "act": "${accountNames[0]}",
      "cat": "Rent/Mortgage",
      "auto": true,
      "bnk": "PARKVIEW APARTMENTS",
      "sch": [{
        "amt": 150000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [1]
      }]
    },
    {
      "nm": "Streaming Service",
      "des": "Video streaming subscription",
      "act": "${accountNames[0]}",
      "cat": "Subscriptions",
      "auto": true,
      "bnk": "STREAMINGCO.COM",
      "sch": [{
        "amt": 1599,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [15]
      }]
    },
    {
      "nm": "Electric Bill",
      "des": "Monthly utility",
      "act": "${accountNames[0]}",
      "cat": "Utilities",
      "auto": true,
      "bnk": "CITY POWER CO",
      "sch": [{
        "amt": 12500,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [20]
      }]
    },
    {
      "nm": "Credit Card Payment",
      "des": "Monthly card payment",
      "act": "${accountNames[0]}",
      "cat": "Credit Cards",
      "auto": true,
      "bnk": "BANK CARD PAYMENT",
      "sch": [{
        "amt": 50000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [25]
      }]
    },
    {
      "nm": "Weekly Groceries",
      "des": "Variable grocery spending",
      "act": "${accountNames[0]}",
      "cat": "Groceries",
      "auto": false,
      "trk": true,
      "sch": [{
        "amt": 15000,
        "rep": true,
        "weekly": true,
        "evy": 1,
        "dys": [1]
      }]
    },
${
      accountNames.length > 1
        ? `{
      "nm": "Savings Auto-Transfer",
      "act": "${accountNames[0]}",
      "cat": "Savings Transfer",
      "xfr": "${accountNames[1]}",
      "auto": true,
      "bnk": "TRANSFER TO SAVINGS",
      "sch": [{
        "amt": 50000,
        "rep": true,
        "weekly": false,
        "evy": 1,
        "dts": [1]
      }]
    }`
        : `{
      "nm": "Fuel",
      "des": "Gas station purchases",
      "act": "${accountNames[0]}",
      "cat": "Fuel",
      "auto": false,
      "trk": true,
      "sch": [{
        "amt": 6000,
        "rep": true,
        "weekly": true,
        "evy": 1,
        "dys": [1]
      }]
    }`
    }
  ]
}

=== CRITICAL RULES ===

1. FIELD NAMES: Use abbreviated names exactly as shown (nm, des, act, cat, sch, amt, etc.)

2. AMOUNTS: Always in CENTS (integer). $25.99 = 2599

3. ICONS - CRITICAL:
   - ONLY use icons from the VALID ICONS list above. Any other name will fail validation.
   - Do NOT invent icons. If unsure, use a safe default: Wallet, Shield, Receipt, FileText
   - Common mistakes: Home(wrong)→House, Gas(wrong)→Fuel, Money(wrong)→DollarSign
   - Each ACCOUNT must have a UNIQUE icon (no duplicates across accounts)

4. SCHEDULES:
   - Weekly: "weekly": true, "dys": [1-7] (1=Sunday, 7=Saturday)
   - Monthly: "weekly": false, "dts": [1-31 or 32 for last day]
   - dts=32 means "last day of month" - auto-adjusts to 28/29/30/31 based on month
   - Frequency detection: Count ACTUAL days between transactions
     * ~7 days apart = weekly (evy:1)
     * ~14 days apart = biweekly (evy:2)
     * ~30 days apart = monthly
   - Optional: "beg" (start date YYYY-MM-DD), "hasEnd" + "end" (end date)

5. PAYMENT DATE VARIATIONS:
   - Dates <20 days apart for same vendor = SAME monthly bill (not multiple)
   - Use earliest/most common date. Bills shift due to weekends/holidays.
   - Example: Payment on 1st, then 30th, then 2nd = ONE monthly item on dts=[1]

6. TRACKING MODE ("trk": true):
   - SET for variable spending: groceries, gas, dining, coffee, shopping
   - OMIT for fixed payments: rent, salary, subscriptions, insurance

7. TRANSFERS vs EXPENSES:
   - Transfer (typ="T"): ONLY checking ↔ savings. Requires "xfr" field pointing to an EXISTING account name from the accounts array. MUST be top-level (no "par").
   - IMPORTANT: Only create transfers if you have 2+ accounts. The "xfr" field MUST match an account "nm" exactly.
   - Expense (typ="E"): Credit card payments, investments, loans, all other outflows. NO "xfr" field.

8. CATEGORIES - CREATE A RICH HIERARCHY:
   - CREATE parent categories AND subcategories based on transaction patterns
   - Suggested structure (create subcategories where you see matching transactions):
     * Income → Salary, Freelance, Other Income
     * Housing → Rent/Mortgage, Utilities, Home Maintenance
     * Transportation → Fuel, Vehicle Payment, Auto Insurance, Parking, Public Transit
     * Food → Groceries, Dining Out, Coffee
     * Financial → Credit Cards, Loans, Retirement Savings, Investment Contributions
     * Services → Phone & Internet, Subscriptions, Personal Services
     * Healthcare → Medical, Pharmacy, Insurance
     * Shopping → Clothing, Electronics, General
     * Kids → Activities, School, Childcare (if applicable)
   - Subcategory names must be DIFFERENT from parent (not "Food" under "Food")
   - Item names must be DIFFERENT from category (not "Groceries" in category "Groceries")
   - Avoid single subcategory - use 2+ or make it top-level
   - Income (typ="I"): GREEN colors only
   - Expenses (typ="E"): NO green (no #00FF00, #90EE90, #228B22, #32CD32, lime, mint, forest, olive)
   - Transfers (typ="T"): Blue/purple, MUST be top-level (no "par")

9. BANK STATEMENT FIELD ("bnk") - CRITICAL FOR TRANSACTION MATCHING:
   - INCLUDE for ALL fixed recurring items (rent, utilities, subscriptions, insurance, loans, credit cards, paychecks, transfers)
   - Extract the CONSISTENT part from transaction descriptions (remove dates, amounts, reference numbers):
     * "STREAMINGCO.COM 10/23 $15.99" → bnk: "STREAMINGCO.COM"
     * "MOBILE CARRIER*8472" → bnk: "MOBILE CARRIER"
     * "BANK CARD PAYMENT 1234" → bnk: "BANK CARD PAYMENT"
     * "ACH DIRECT DEP EMPLOYER" → bnk: "DIRECT DEP EMPLOYER" or "EMPLOYER"
     * "TRANSFER TO SAVINGS" → bnk: "TRANSFER TO SAVINGS"
     * "PARKVIEW APTS PMT" → bnk: "PARKVIEW APTS"
   - OMIT ONLY for tracking items (trk:true) like groceries, gas, dining - they match multiple merchants

10. DESCRIPTION FIELD ("des"):
    - Use generic descriptions (not brand names)
    - Include reasoning for schedule: "Monthly bill (detected every ~30 days on 15th)"

11. RECURRING ONLY: Only include transactions appearing 3+ times. Group similar transactions (all grocery stores → one "Groceries" item with trk:true).

12. NO "sort" FIELD: Never include sort/sortOrder. It's auto-generated.

13. OUTPUT: Return ONLY valid JSON. No markdown, no explanation, no backticks.`;
  }

  /**
   * Generate transaction matching prompt for planner mode.
   */
  static generatePlannerMatchingPrompt(
    accountSections: PlannerFileSection[],
    budgetCurrency?: string,
  ): string {
    const sectionsText = accountSections
      .map(
        (section) => `
ACCOUNT: ${section.accountName}

SCHEDULED ITEMS:
${
  section.scheduledItems.length > 0
    ? section.scheduledItems
        .map(
          (item: any, i: number) =>
            `${i + 1}. ${item.itemName || item.nm} | $${((item.amount || item.amt || 0) / 100).toFixed(2)} | ${item.date} | ID:${item.itemId} | Pos:${item.pos}${item.bnk ? ` | BNK:${item.bnk}` : ''}${item.trk ? ' | TRACKING' : ''}${item.periodStart ? ` | Period:${item.periodStart}-${item.periodEnd}` : ''}`,
        )
        .join('\n')
    : 'None'
}

TRANSACTIONS:
${section.content}`,
      )
      .join('\n\n---\n');

    return `TASK: Match bank transactions to scheduled budget items.

${sectionsText}

=== MATCHING RULES ===

FIXED ITEMS (no trk flag): Match ONE transaction per occurrence
PRIORITY ORDER for matching:
1. BANK STATEMENT PATTERN (BNK field) - HIGHEST PRIORITY
   - If item has BNK field, search for that pattern in transaction descriptions
   - BNK contains the merchant identifier (e.g., "STREAMCO.COM", "ACME INC PAYROLL")
   - Match if transaction description CONTAINS the BNK pattern (case-insensitive)
   - Example: BNK:"STREAMCO" matches "STREAMCO.COM/BILL 12.99"
2. Amount tolerance: within $5 of scheduled amount
3. Date tolerance: weekly ±2 days, biweekly ±3 days, monthly ±5 days

Examples: Streaming subscription, Paycheck, Rent, Insurance

TRACKING ITEMS (trk=true): Match ALL qualifying transactions in period
- NO BNK field - these match by category, not specific merchant
- Budget amount is spending limit, not transaction amount
- Use the Period range to find ALL matching transactions
- Match ALL in category:
  * Groceries: Any supermarket, grocery store, wholesale club
  * Gas: Any gas station, fuel station
  * Dining: Any RESTAURANT, CAFE, GRILL, fast food, delivery service
- Example: "Groceries" Period:09/28-10/04 → match GROCERY STORE A 09/28, SUPERMARKET B 09/29, MARKET C 09/30 = ALL 3 transactions

TRANSFER ITEMS:
- May have BNK field (e.g., "TRANSFER TO SAVINGS", "AUTO SAVE")
- Look for transfer patterns in descriptions
- Match debits from checking OR credits to savings
- ONE match per scheduled occurrence (like fixed items)

EXPENSE ITEMS (Credit Cards, Investments, Loans):
- Use BNK field if present for merchant matching
- Credit card: "Payment to [Card]", "CC Payment", "[Bank] Card Payment"
- Investment: "401k", "IRA", retirement accounts, brokerage transfers
- Loans: "Student Loan", "Car Payment", "Loan Payment"
- These are EXPENSES leaving checking/savings, match to scheduled payment items

=== OUTPUT FORMAT ===

{
  "matches": {
    "${accountSections[0]?.accountName || 'Account'}": [
      {
        "itemId": "from_scheduled_item",
        "eventPos": 1,
        "itemName": "item_name",
        "isTracking": false,
        "period": "09/28-10/04",
        "matches": [
          {"date": "YYYY-MM-DD", "description": "merchant", "amount": -12.34, "hash": "hash_from_transaction"}
        ]
      }
    ]
  }
}

=== CRITICAL RULES ===

1. Use EXACT hash values from the Hash column - do not concatenate or modify
2. Empty arrays OK if no confident matches - do not guess
3. Tracking items: include ALL qualifying transactions in period
4. Fixed items: ONE match per occurrence
5. Overlapping periods: match to FIRST item only${
      budgetCurrency
        ? `
6. Currency: Budget uses ${budgetCurrency}. If transactions use different currency, return:
   {"error": "Currency mismatch: Transactions appear to be in [DETECTED] but budget uses ${budgetCurrency}"}`
        : ''
    }

Return ONLY valid JSON. No markdown, no explanation.`;
  }

  /**
   * Generate error correction prompt for validation failures.
   */
  static generateErrorCorrectionPrompt(validationErrors: string[]): string {
    return `Fix these validation errors and return corrected JSON:

${validationErrors.map((err, i) => `${i + 1}. ${err}`).join('\n')}

Return ONLY valid JSON.`;
  }

  /**
   * Generate a refinement prompt for improving AI results.
   */
  static generateRefinementPrompt(
    originalResponse: string,
    refinementInstructions: string,
  ): string {
    return `Refine this budget based on the instructions:

BUDGET:
${originalResponse}

INSTRUCTIONS:
${refinementInstructions}

Return ONLY valid JSON.`;
  }
}
