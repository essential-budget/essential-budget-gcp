/**
 * Prompt Generation Service
 *
 * Generates efficient, clear prompts for AI budget creation.
 * Optimized for compatibility across AI providers (Claude, Gemini, etc.)
 */

import { toJSONSchema } from 'zod';
import { aiBudgetDataSchema } from '../schemas/budget-data';
import { aiTransactionMatchingRawSchema } from '../schemas/ai-transaction-matching.schema';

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
  scheduledItemEvents: any[];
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
    return `You are an expert financial analyst. Your task is to analyze bank transactions and create a budget in the specified JSON format Only respond with pure JSON.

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
   * Get the expert system context for transaction matching.
   * Contains persona and high-level philosophy only. Detailed instructions are in the standard prompt.
   */
  static getTransactionMatchingSystemContext(): string {
    return `You are an expert at matching bank transactions to scheduled budget items.

Your expertise includes:
- Pattern recognition in transaction descriptions
- Understanding billing cycle variations
- Merchant name normalization
- Distinguishing between fixed payments and variable spending

Your goal is to find the most likely match for each scheduled event. The user will review your suggestions and confirm or reject them. Prioritize finding matches when reasonable criteria are met, but leave events unmatched if no transaction reasonably fits.

Note: The user may provide transactions for only some accounts. Events for accounts without uploaded transactions will naturally have no matches.`;
  }

  /**
   * Get the JSON schema for AI budget creation validation.
   * Only included in BYOAI prompts (not integrated AI which uses structured outputs).
   * Dynamically generated from the Zod schema to stay in sync.
   */
  static getBudgetJsonSchema(): string {
    // Use 'any' for transforms since they can't be represented in JSON Schema
    // The actual Zod validation will still enforce the full schema
    const jsonSchema = toJSONSchema(aiBudgetDataSchema, {
      unrepresentable: 'any',
    });
    return `=== JSON SCHEMA (your response MUST validate against this) ===

${JSON.stringify(jsonSchema, null, 2)}`;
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
    const jsonSchema = this.getBudgetJsonSchema();

    return `${systemContext}

---

${userPrompt}

${jsonSchema}`;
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

    // Build transaction sections with clear separation markers
    let transactionData = '';
    if (fileSections?.length > 0) {
      transactionData = fileSections
        .map(
          ({ accountName, content }, i) =>
            `[ACCOUNT ${i + 1}: "${accountName}" - SEPARATE BANK ACCOUNT]
${content || transactionText}`,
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

TRANSACTIONS (normalized format: Date,Description,Amount,Balance):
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
- "auto" (REQUIRED boolean: true=auto-resolve, false=manual confirm)
- "trk" (tracking mode for variable spending)
- "xfr" (transfer destination account) - ONLY include for transfers, OMIT entirely otherwise
- "par" (parent category name) - for subcategories
- "bnk" (bank merchant name) - for transaction matching

VALID ICONS (use ONLY these exact names):
${VALID_ICONS.join(', ')}
Common mistakes: Home→House, Gas→Fuel, Money→DollarSign, Utensils→UtensilsCrossed

COLORS:
- Income categories: Use GREEN (clr="${incomeColorEx.text}" bg="${
      incomeColorEx.background
    }")
- Expense categories: NO green allowed. Use: ${expenseColorExamples}
- Transfer categories: Use blue/purple (clr="#FFFFFF" bg="#0066FF")
- Each category needs unique colors with high contrast

=== EXAMPLE ===
{
  "backupDate": "${currentDate}T00:00:00.000Z",
  "backupType": "complete",
  "budget": {"nm": "${budgetName}", "cur": "${currency}"},
  "accounts": [{"nm": "${
    accountNames[0]
  }", "des": "Primary", "bal": 150000, "icn": "Wallet", "clr": "#0066FF", "bg": "#E5F4FF"}],
  "categories": [
    {"typ": "I", "nm": "Income", "icn": "TrendingUp", "clr": "${
      incomeColorEx.text
    }", "bg": "${incomeColorEx.background}"},
    {"typ": "I", "nm": "Salary", "par": "Income", "icn": "Briefcase", "clr": "${
      incomeColorEx.text
    }", "bg": "${incomeColorEx.background}"},
    {"typ": "T", "nm": "Savings Transfer", "icn": "PiggyBank", "clr": "#FFFFFF", "bg": "#0066FF"},
    {"typ": "E", "nm": "Housing", "icn": "House", "clr": "${
      theme.examples[0].text
    }", "bg": "${theme.examples[0].background}"},
    {"typ": "E", "nm": "Rent", "par": "Housing", "icn": "Building", "clr": "${
      theme.examples[0].text
    }", "bg": "${theme.examples[0].background}"},
    {"typ": "E", "nm": "Food", "icn": "UtensilsCrossed", "clr": "${
      theme.examples[1].text
    }", "bg": "${theme.examples[1].background}"},
    {"typ": "E", "nm": "Groceries", "par": "Food", "icn": "ShoppingCart", "clr": "${
      theme.examples[1].text
    }", "bg": "${theme.examples[1].background}"}
  ],
  "items": [
    {"nm": "Paycheck", "act": "${
      accountNames[0]
    }", "cat": "Salary", "auto": true, "bnk": "DIRECT DEP EMPLOYER", "sch": [{"amt": 500000, "rep": true, "weekly": false, "evy": 1, "dts": [15]}]},
    {"nm": "Rent", "act": "${
      accountNames[0]
    }", "cat": "Rent", "auto": true, "bnk": "ACH PROPERTY MGMT", "sch": [{"amt": 150000, "rep": true, "weekly": false, "evy": 1, "dts": [1]}]},
    {"nm": "Groceries", "act": "${
      accountNames[0]
    }", "cat": "Groceries", "trk": true, "sch": [{"amt": 15000, "rep": true, "weekly": true, "evy": 1, "dys": [1]}]}${
      accountNames.length > 1
        ? `,
    {"nm": "To Savings", "act": "${accountNames[0]}", "cat": "Savings Transfer", "xfr": "${accountNames[1]}", "bnk": "TRANSFER TO SAVINGS", "sch": [{"amt": 50000, "rep": true, "weekly": false, "evy": 1, "dts": [1]}]}`
        : ''
    }
  ]
}

=== RULES ===

1. ACCOUNT SEPARATION: Each file = separate bank account. Never mix transactions between accounts. If same vendor in multiple accounts, create separate items. Balance: use "Balance" column if present, else "BEGINNING BALANCE", else 0.

2. FIELD NAMES: Use abbreviated names exactly (nm, des, act, cat, sch, amt, etc.)

3. AMOUNTS: Always CENTS (integer). $25.99 = 2599

4. ICONS: Only use icons from VALID ICONS list. If unsure: Wallet, Shield, Receipt, FileText. Each account needs unique icon.

5. SCHEDULES:
   - Weekly: "weekly": true, "dys": [1-7] (1=Sun, 7=Sat)
   - Monthly: "weekly": false, "dts": [1-31, or 32=last day of month]
   - Detect frequency: ~7 days=weekly, ~14 days=biweekly (evy:2), ~30 days=monthly
   - Optional: "beg"/"end" dates (YYYY-MM-DD), "hasEnd": true

6. DATE VARIATIONS: Payments <20 days apart for same vendor = ONE monthly bill. Use most common date.

7. TRACKING ("trk": true): For discretionary spending with MULTIPLE purchases per period (groceries, gas, dining). NOT for utility bills or monthly payments, even if amounts vary.

8. TRANSFERS vs EXPENSES:
   - Transfer (typ="T"): Only checking↔savings. Requires "xfr" matching an account "nm". Must be top-level (no "par"). Only if 2+ accounts.
   - Expense (typ="E"): Credit cards, investments, loans, all outflows. No "xfr".

9. CATEGORIES: Create parent+subcategories. Subcategory names ≠ parent name. Item names ≠ category name. Use 2+ subcategories or make top-level. Income=green, Expense=no green, Transfer=blue/purple+top-level.

10. BNK FIELD: Include "bnk" for all non-tracking items. Extract the merchant name from the transaction description, removing dates/amounts/refs. Omit for tracking items (trk: true).

11. RECURRING ONLY: Include transactions appearing 3+ times. Group similar merchants into one tracking item.

12. OUTPUT: Valid JSON only. No markdown, no backticks, no explanation.`;
  }

  /**
   * Generate transaction matching prompt for planner mode.
   */
  static generatePlannerMatchingPrompt(
    accountSections: PlannerFileSection[],
  ): string {
    const sectionsText = accountSections
      .map(
        (section, idx) => `
[ACCOUNT ${idx + 1}: "${section.accountName}" | actId: ${section.accountId || 'unknown'}]

SCHEDULED ITEMS (use itmId and pos values exactly as shown):
${
  section.scheduledItemEvents?.length > 0
    ? section.scheduledItemEvents
        .map((event: any, i: number) => {
          // Support both transformed format (from usePlannerMode) and raw ItemEvent
          const name = event.itemName || event.nm || 'Unknown';
          const amount = event.amount || event.amt || 0;
          // date field from transformed format, or extract from dueOn
          const date = event.date || (event.dueOn ? (typeof event.dueOn === 'string' ? event.dueOn.split('T')[0] : event.dueOn.toISOString().split('T')[0]) : 'Unknown');
          // itemId from transformed format, or from nested item object
          const itmId = event.itemId || event.item?.id || event.id;
          const pos = event.pos ?? 0;
          // bnk from transformed format or nested item
          const bnk = event.bnk || event.item?.bnk;
          // trk from transformed format or nested item
          const trk = event.trk || event.item?.trk;

          return `${i + 1}. ${name} | $${(amount / 100).toFixed(2)} | ${date} | itmId:${itmId} | pos:${pos}${
            bnk ? ` | BNK:${bnk}` : ''
          }${trk ? ' | trk:true' : ''}${
            event.periodStart
              ? ` | Period:${event.periodStart}-${event.periodEnd}`
              : ''
          }`;
        })
        .join('\n')
    : 'None'
}

TRANSACTIONS (Date,Description,Amount,Hash):
${section.content}`,
      )
      .join('\n\n');

    return `TASK: Match bank transactions to scheduled budget items.

${sectionsText}

=== MATCHING CRITERIA ===

All three criteria are equally important for a confident match:

1. DATE - Transaction must be within tolerance of the scheduled date
   - Weekly items: ±2 days
   - Bi-weekly items: ±3 days
   - Monthly items: ±5 days

2. AMOUNT - Transaction amount must be within tolerance
   - ±$5 OR ±5%, whichever is greater
   - Example: $100 item matches $95-$105; $20 item matches $15-$25

3. BNK PATTERN - If the item has a BNK field, the transaction description must contain it
   - BNK is the merchant/company name extracted from bank transactions when the budget was created
   - Case-insensitive substring match (e.g., BNK "ACME ELECTRIC" matches "ACME ELECTRIC COMPANY PAYMENT")
   - If no BNK field, match on date and amount only

=== ITEM TYPES ===

FIXED ITEMS (no trk flag): Match ONE transaction per scheduled occurrence
- All applicable criteria must align (date, amount, and BNK if present)

TRACKING ITEMS (trk=true): Match ALL transactions in the period by category
- Match by category type (groceries→supermarkets, gas→stations, dining→restaurants)
- Budget amount represents spending limit, not exact match

TRANSFERS: Match debits from source account OR credits to destination account
- ONE match per scheduled occurrence

=== OUTPUT FORMAT ===

[
  {
    "actId": "account_uuid_from_scheduled_items",
    "events": [
      {
        "itmId": "item_uuid_from_scheduled_item",
        "pos": 1,
        "trk": false,
        "matches": [{"hash": "hash_from_transaction"}]
      }
    ]
  }
]

Field abbreviations: actId=account ID, itmId=item ID, pos=position, trk=tracking

=== CRITICAL RULES ===

1. HASH VALUES ARE SACRED:
   - Copy hash values EXACTLY as shown - character for character
   - Do NOT truncate, combine, generate, or modify hashes
   - BEFORE outputting JSON: Verify EVERY hash in your response exists in the transaction data above
   - If you cannot find a hash, do NOT include that match
   - The system will reject any hash that doesn't match exactly

2. ACCOUNT SEPARATION:
   - Each account section contains transactions from a SEPARATE bank account
   - NEVER match a transaction from one account to an item belonging to a different account
   - The output must organize matches by the correct account name

3. PREFER OLDER EVENTS: If a transaction could match multiple overlapping events, always match to the OLDEST event first (resolve older scheduled items before newer ones)

4. ONE TRANSACTION, ONE MATCH: Each transaction can only be matched once - do not match the same transaction to multiple events

5. Empty arrays OK if no confident matches - do not guess

Return ONLY valid JSON. No markdown, no explanation.`;
  }

  /**
   * Get the JSON schema for AI transaction matching validation.
   * Only included in BYOAI prompts (not integrated AI which uses structured outputs).
   * Dynamically generated from the Zod schema to stay in sync.
   */
  /**
   * Recursively remove additionalProperties from a JSON Schema object.
   * This is noise that doesn't help the AI - we ignore extra fields anyway.
   */
  private static removeAdditionalProperties(obj: unknown): unknown {
    if (obj === null || typeof obj !== 'object') {
      return obj;
    }
    if (Array.isArray(obj)) {
      return obj.map((item) => this.removeAdditionalProperties(item));
    }
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key === 'additionalProperties') {
        continue; // Skip this key entirely
      }
      result[key] = this.removeAdditionalProperties(value);
    }
    return result;
  }

  static getPlannerJsonSchema(): string {
    // Use the RAW schema (no transforms) for clean JSON Schema generation
    const jsonSchema = toJSONSchema(aiTransactionMatchingRawSchema);
    // Remove all additionalProperties - it's JSON Schema noise that doesn't help the AI
    const cleanedSchema = this.removeAdditionalProperties(jsonSchema);
    return `=== JSON SCHEMA (your response MUST validate against this) ===

${JSON.stringify(cleanedSchema, null, 2)}`;
  }

  /**
   * Generate planner matching prompt with expert context and JSON schema.
   * Use for user-provided AI (BYOAI) where system messages aren't available.
   */
  static generatePlannerMatchingPromptWithContext(
    accountSections: PlannerFileSection[],
  ): string {
    const systemContext = this.getTransactionMatchingSystemContext();
    const basePrompt = this.generatePlannerMatchingPrompt(accountSections);
    const jsonSchema = this.getPlannerJsonSchema();

    return `${systemContext}

---

${basePrompt}

${jsonSchema}`;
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
