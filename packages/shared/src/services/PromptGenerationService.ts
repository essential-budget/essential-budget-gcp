/**
 * Prompt Generation Service
 *
 * Generates efficient, clear prompts for AI budget creation.
 * Optimized for compatibility across AI providers (Claude, Gemini, etc.)
 */

import { toJSONSchema } from 'zod';
import { aiBudgetDataSchema } from '../schemas/budget-data';
import { aiTransactionMatchingRawSchema } from '../schemas/ai-transaction-matching.schema';
import { ThemeDataRawSchema } from '../schemas/budget-tracker/theme.schema';

/**
 * Default placeholder color for AI-generated budgets.
 * The actual colors will be applied by the selected theme.
 */
const PLACEHOLDER_COLOR = '#888888';

/**
 * Sanitize a string for safe embedding in AI prompts.
 * Removes characters that could break prompt structure or enable injection.
 */
function sanitizeForPrompt(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/[\r\n]+/g, ' ') // Collapse newlines to spaces
    .replace(/["""]/g, "'") // Replace double quotes with single
    .replace(/[\\`]/g, '') // Remove backslashes and backticks
    .trim()
    .substring(0, 200); // Cap length
}

/** Known recurring charge from Plaid's recurring transactions API */
export interface RecurringStream {
  merchantName: string;
  frequency: string;
  lastAmount: number;
  isActive: boolean;
  /** Plaid stream ID — AI must pass this through as plaidStreamId on the created item */
  streamId?: string;
  /** 'inflow' or 'outflow' — determines Income vs Expense categorization */
  streamType?: string;
  /** Plaid personal_finance_category primary (e.g., 'FOOD_AND_DRINK', 'ENTERTAINMENT') */
  categoryPrimary?: string;
}

export interface FileSection {
  accountName: string;
  content: string;
  /** Plaid account ID (our internal UUID) for linking during budget creation */
  plaidAccountId?: string;
  /** Known recurring charges from Plaid (only for Plaid-created budgets) */
  recurringStreams?: RecurringStream[];
}

export interface PlannerFileSection extends FileSection {
  accountId?: string;
  /**
   * Wire key: this exact field name is sent to POST /api/budgets/match-transactions
   * (see backend `auto-resolve.input.ts` AccountSectionSchema). The entries are
   * scheduled Flow Events; do not rename the key without a protocol migration.
   */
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
  'Trash',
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
   * Get the expert system context for budget analysis.
   * Analyzes spending patterns and suggests budget adjustments.
   */
  static getBudgetAnalysisSystemContext(): string {
    return `You are an expert financial analyst. Your task is to compare a user's actual bank transactions against their existing budget and suggest improvements.

CRITICAL OUTPUT RULES:
- Your ENTIRE response must be ONLY the JSON object - nothing else
- Do NOT include any explanation, analysis, or commentary
- Do NOT use markdown code blocks or backticks
- Start your response with { and end with }

Your expertise includes:
- Detecting recurring spending patterns across all frequencies (weekly, biweekly, monthly, quarterly, annually)
- Identifying new subscriptions and bills from transaction history
- Detecting significant changes in spending amounts
- Recognizing when recurring charges have stopped`;
  }

  /**
   * Get the expert financial analyst system context for budget creation.
   */
  static getBudgetCreationSystemContext(): string {
    return `You are an expert financial analyst. Your task is to analyze bank transactions and create a budget in the specified JSON format.

CRITICAL OUTPUT RULES:
- Your ENTIRE response must be ONLY the JSON object - nothing else
- Do NOT include any explanation, analysis, or commentary
- Do NOT use markdown code blocks or backticks
- Do NOT create a downloadable file or artifact
- Start your response with { and end with }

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
    return `You are an expert at matching bank transactions to scheduled budget flows.

CRITICAL OUTPUT RULES:
- Your ENTIRE response must be ONLY the JSON array - nothing else
- Do NOT include any explanation, analysis, or commentary
- Do NOT use markdown code blocks or backticks
- Do NOT create a downloadable file or artifact
- Start your response with [ and end with ]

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
    budgetName: string,
    currency: string,
    fileSections: FileSection[],
  ): string {
    const systemContext = this.getBudgetCreationSystemContext();
    const userPrompt = this.generateBudgetPrompt(
      transactionText,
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
    budgetName: string,
    currency: string,
    fileSections: FileSection[],
    /** Pre-created items from Plaid recurring streams. AI should not duplicate these. */
    preCreatedItems?: Array<{
      nm: string;
      act: string;
      cat: string;
      bnk?: string;
    }>,
  ): string {
    const currentDate = new Date().toISOString().split('T')[0];

    // Build account names
    const accountNames =
      fileSections?.length > 0
        ? fileSections.map((f) => f.accountName)
        : ['Main Checking'];

    // Build transaction sections with clear separation markers
    let transactionData = '';
    if (fileSections?.length > 0) {
      transactionData = fileSections
        .map(({ accountName, content, recurringStreams }, i) => {
          let section = `[ACCOUNT ${i + 1}: "${accountName}" - SEPARATE BANK ACCOUNT]\n${content || transactionText}`;

          // Append known recurring charges if available (Plaid data only)
          if (recurringStreams?.length) {
            const activeStreams = recurringStreams.filter((s) => s.isActive);
            if (activeStreams.length > 0) {
              section += `\n\n[KNOWN RECURRING CHARGES for "${accountName}"]\n`;
              section += activeStreams
                .map((s) => {
                  const streamIdPart = s.streamId
                    ? ` [streamId: ${s.streamId}]`
                    : '';
                  return `${sanitizeForPrompt(s.merchantName)}: $${Math.abs(s.lastAmount / 100).toFixed(2)} ${s.frequency}${streamIdPart}`;
                })
                .join('\n');
            }
          }

          return section;
        })
        .join('\n\n');
    } else {
      transactionData = transactionText;
    }

    // Add recurring streams instruction if any sections have them
    const hasRecurringStreams = fileSections?.some(
      (s) => s.recurringStreams?.length,
    );
    const hasStreamIds = fileSections?.some((s) =>
      s.recurringStreams?.some((r) => r.streamId),
    );
    const recurringInstruction = hasRecurringStreams
      ? `\n- KNOWN RECURRING CHARGES are pre-detected subscriptions from the bank. Match them to transactions first by name, then by amount and timing if names differ (bank descriptions may not match merchant names). Use their frequency (e.g. ANNUALLY) even if only 1-2 transactions appear in the history. Do NOT create duplicate items — if a known recurring charge matches a transaction, create ONE item using the cleaner name.${
          hasStreamIds
            ? '\n- PLAID STREAM ID: If a known recurring charge has a [streamId: ...], include "pld": "..." on that item (pld = plaid stream ID). This links the item to bank data for automatic sync. Copy the streamId exactly — do not modify it. Items without a streamId should NOT have a pld field.'
            : ''
        }`
      : '';

    return `TASK: Analyze transactions and output a valid JSON budget with ONLY recurring transactions.

ACCOUNTS TO CREATE (use these exact names):
${accountNames.map((n, i) => `${i + 1}. "${n}"`).join('\n')}

TRANSACTIONS (normalized format: Date,Description,Amount,Balance):
${transactionData}

=== OUTPUT SCHEMA ===

Field names are ABBREVIATED. Use exactly as shown:
- "nm" (name), "des" (description), "cur" (currency)
- "typ" (type: "I"=Income, "E"=Expense, "T"=Transfer)
- "icn" (icon), "clr" (use "${PLACEHOLDER_COLOR}" - colors are applied by theme)
- "act" (account name), "cat" (category name)
- "sch" (schedules array), "amt" (amount in CENTS)
- "rep" (recurring=true), "evy" (every N periods)
- "weekly" (true=weekly, false=monthly)
- "dys" (days of week 1-7, Sunday=1) - for weekly
- "dts" (days of month 1-31, or 32=last day) - for monthly
- "auto" (REQUIRED boolean: true=predictable fixed-amount charges, false=variable or discretionary)
- "trk" (tracking mode for variable spending)
- "xfr" (transfer destination account) - ONLY include for transfers, OMIT entirely otherwise
- "par" (parent category name) - for subcategories
- "bnk" (bank merchant name) - for transaction matching
- "pld" (plaid stream ID) - ONLY include if provided in known recurring charges

VALID ICONS (use ONLY these exact names):
${VALID_ICONS.join(', ')}
Common mistakes: Home→House, Gas→Fuel, Money→DollarSign, Utensils→UtensilsCrossed

=== EXAMPLE ===
{
  "backupDate": "${currentDate}T00:00:00.000Z",
  "backupType": "complete",
  "budget": {"nm": "${budgetName}", "cur": "${currency}"},
  "accounts": [{"nm": "${
    accountNames[0]
  }", "des": "Primary", "bal": 150000, "icn": "Wallet", "clr": "${PLACEHOLDER_COLOR}"}],
  "categories": [
    {"typ": "I", "nm": "Income", "icn": "TrendingUp", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "I", "nm": "Salary", "par": "Income", "icn": "Briefcase", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "T", "nm": "Savings Transfer", "icn": "PiggyBank", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "E", "nm": "Housing", "icn": "House", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "E", "nm": "Rent", "par": "Housing", "icn": "Building", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "E", "nm": "Food", "icn": "UtensilsCrossed", "clr": "${PLACEHOLDER_COLOR}"},
    {"typ": "E", "nm": "Groceries", "par": "Food", "icn": "ShoppingCart", "clr": "${PLACEHOLDER_COLOR}"}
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
    }", "cat": "Groceries", "auto": false, "trk": true, "sch": [{"amt": 15000, "rep": true, "weekly": true, "evy": 1, "dys": [1]}]}${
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

7. TRACKING & AUTO-PAY (these go together):
   - "trk": true + "auto": false → Discretionary spending with MULTIPLE purchases per period. Examples: groceries, gas, dining, coffee shops, rideshare (Uber/Lyft), fast food (McDonald's, Starbucks). These are NOT auto-pay because amounts vary each time.
   - "trk": false + "auto": true → Fixed, predictable charges automatically deducted. Examples: rent, subscriptions (Netflix, Spotify), insurance, loan payments, salary deposits.
   - "trk": false + "auto": false → One-off or manual payments. When in doubt, use this.
   - NEVER use "trk": true + "auto": true (contradictory: variable spending cannot be auto-pay).

9. TRANSFERS vs EXPENSES:
   - Transfer (typ="T"): Only checking↔savings. Requires "xfr" matching an account "nm". Must be top-level (no "par"). Only if 2+ accounts.
   - Expense (typ="E"): Credit cards, investments, loans, all outflows. No "xfr".

10. CATEGORIES: Create parent+subcategories. Subcategory names ≠ parent name. Item names ≠ category name. Use 2+ subcategories or make top-level. Transfer categories must be top-level (no "par").

11. BNK FIELD: Include "bnk" for all non-tracking items. Extract the merchant name from the transaction description, removing dates/amounts/refs. Omit for tracking items (trk: true).

12. RECURRING ONLY: Include transactions appearing 3+ times. Group similar merchants into one tracking item.${recurringInstruction}
${
  preCreatedItems?.length
    ? `
13. PRE-CREATED ITEMS: The following items have already been created from bank-detected recurring charges. DO NOT create duplicate items for these. You MAY reuse their categories for new items, and you SHOULD create better category names/hierarchy that covers both these items and any new ones you discover. Do NOT include these items in your response — they will be merged automatically.
${preCreatedItems.map((item) => `   - "${sanitizeForPrompt(item.nm)}" (account: "${sanitizeForPrompt(item.act)}", category: "${sanitizeForPrompt(item.cat)}"${item.bnk ? `, bank: "${sanitizeForPrompt(item.bnk)}"` : ''})`).join('\n')}

14. OUTPUT: Your ENTIRE response must be ONLY the JSON object. No analysis, no explanation, no "here is the JSON", no markdown, no code blocks, no backticks. Start with { and end with } - nothing before or after.`
    : `
13. OUTPUT: Your ENTIRE response must be ONLY the JSON object. No analysis, no explanation, no "here is the JSON", no markdown, no code blocks, no backticks. Start with { and end with } - nothing before or after.`
}`;
  }

  /**
   * Generate prompt for AI budget analysis.
   * Compares actual spending (transactions) against budget flows to find
   * new flows, amount changes, and inactive flows.
   *
   * Wire note: the model's OUTPUT keys are `newFlows`/`flowId` and the
   * per-flow prompt label is `flowId` (renamed from `newItems`/`itemId` in
   * slice 5.1, complete-rename decision L5).
   */
  static generateBudgetAnalysisPrompt(
    budgetFlows: Array<{
      flowId: string;
      name: string;
      amount: number; // cents
      frequency: string; // human-readable: "monthly", "weekly", etc.
      accountName: string;
      bnk?: string | null;
      isTracking?: boolean;
      plaidStreamId?: string | null;
    }>,
    accountSections: Array<{
      accountName: string;
      transactions: string; // CSV: Date,Description,Amount
    }>,
    recurringStreams: Array<{
      streamId: string;
      merchant: string;
      frequency: string;
      amount: number; // cents
      accountName: string;
    }>,
    categories: Array<{
      name: string;
      parentName?: string | null; // null/undefined for top-level
      type: 'I' | 'E' | 'T'; // Income / Expense / Transfer
    }>,
  ): string {
    const flowsList = budgetFlows
      .map((flow) => {
        const amt = `$${Math.abs(flow.amount / 100).toFixed(2)}`;
        const parts = [
          `"${sanitizeForPrompt(flow.name)}"`,
          `${amt}/${flow.frequency}`,
          `account: "${sanitizeForPrompt(flow.accountName)}"`,
          `flowId: ${flow.flowId}`,
        ];
        if (flow.bnk) parts.push(`bnk: "${sanitizeForPrompt(flow.bnk)}"`);
        if (flow.isTracking) parts.push('tracking');
        if (flow.plaidStreamId) parts.push(`pld: ${flow.plaidStreamId}`);
        return `- ${parts.join(' | ')}`;
      })
      .join('\n');

    const streamsList = recurringStreams
      .map(
        (s) =>
          `- "${sanitizeForPrompt(s.merchant)}" | $${Math.abs(s.amount / 100).toFixed(2)} ${s.frequency} | account: "${sanitizeForPrompt(s.accountName)}" | streamId: ${s.streamId}`,
      )
      .join('\n');

    const categoriesList = categories
      .map((c) => {
        const typeLabel =
          c.type === 'I' ? 'income' : c.type === 'E' ? 'expense' : 'transfer';
        const parent = c.parentName
          ? ` (under "${sanitizeForPrompt(c.parentName)}")`
          : ' (top-level)';
        return `- "${sanitizeForPrompt(c.name)}" [${typeLabel}]${parent}`;
      })
      .join('\n');

    const transactionData = accountSections
      .map(
        ({ accountName, transactions }, i) =>
          `[ACCOUNT ${i + 1}: "${accountName}"]\n${transactions}`,
      )
      .join('\n\n');

    return `TASK: Analyze recent bank transactions against this budget and suggest improvements.

=== CURRENT BUDGET FLOWS ===
${flowsList || '(no flows)'}

=== KNOWN RECURRING CHARGES (from bank detection) ===
${streamsList || '(none detected)'}

=== AVAILABLE CATEGORIES ===
${categoriesList || '(none)'}

=== RECENT TRANSACTIONS ===
${transactionData || '(no transactions)'}

=== WHAT TO RETURN ===

Return a JSON object with:

{
  "newFlows": [
    {"nm": "Flow Name", "bnk": "MERCHANT DESC", "act": "Account Name", "cat": "Category Name", "amt": 1599, "freq": "monthly", "trk": false, "typ": "E", "pld": "streamId-if-from-bank-detection", "reason": "Brief explanation"}
  ],
  "updates": [
    {"flowId": "existing-flow-uuid", "currentAmt": 40000, "suggestedAmt": 62000, "reason": "Grocery spending averaged $620/mo over last 3 months"}
  ],
  "removals": [
    {"flowId": "existing-flow-uuid", "reason": "No matching transactions found in last 90 days"}
  ],
  "summary": "Found 2 new charges, 1 amount increase, 1 inactive flow"
}

=== RULES ===

1. NEW FLOWS (the "newFlows" array): Recurring patterns (2+ occurrences) in transactions that do NOT match any existing budget flow (by bnk field or name similarity). Detect ALL frequencies:
   - Weekly (~7 days): groceries, gas, coffee
   - Biweekly (~14 days): some paychecks
   - Semi-monthly (1st and 15th): some paychecks
   - Monthly (~30 days): subscriptions, bills, rent
   - Quarterly (~90 days): insurance premiums
   - Annually (~365 days): annual renewals
   Also include known recurring charges (bank-detected) that have no matching budget flow. Include "pld" with the streamId for those.

2. AMOUNT CHANGES (the "updates" array): Compare actual spending to budgeted amounts over recent months. Flag if actual differs by >15% from budget. For tracking flows, sum all transactions matching the merchant/category over the period. Compare at the flow's own frequency (weekly flows weekly, monthly flows monthly).

3. FLOWS TO REVIEW (the "removals" array): Budget flows where no matching transactions appear in recent history (3+ months), suggesting the charge stopped. Match by bnk field or name similarity to transaction descriptions. IMPORTANT: Flows with a "pld" field came from bank-detected recurring charges. Check these against the KNOWN RECURRING CHARGES section by matching the pld value to a streamId. If the stream is still listed there, the flow is still active — do NOT flag it for removal.

4. Do NOT suggest flows that already exist in the budget. Match by bnk field or name.

5. Amounts: transactions are in DOLLARS. Return all amounts in CENTS (integer). $15.99 = 1599.

6. Reference existing flowId exactly for updates and removals.

7. TRACKING & AUTO-PAY (these go together):
   - "trk": true + "auto": false → Discretionary variable spending (groceries, gas, dining, rideshare, coffee, fast food)
   - "trk": false + "auto": true → Fixed predictable charges (subscriptions, rent, insurance, salary)
   - "trk": false + "auto": false → Manual or one-off payments (default when unsure)
   - NEVER use "trk": true + "auto": true

9. "typ": "I" for income (inflow), "E" for expense (outflow).

10. freq values: "weekly", "biweekly", "semi_monthly", "monthly", "quarterly", "annually"

11. CATEGORY ("cat" field on newFlows): Pick the single best match from AVAILABLE CATEGORIES based on the flow name and merchant. Use the EXACT category name as listed (case-sensitive). Match the type: income flows must use a category with [income], expense flows must use [expense]. Prefer the most specific subcategory available; only fall back to a parent if no subcategory fits. If no listed category is a reasonable fit, OMIT the "cat" field — do NOT invent a category name.

12. OUTPUT: Your ENTIRE response must be ONLY the JSON object. No explanation, no markdown. Start with { end with }.`;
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
[ACCOUNT ${idx + 1}: "${section.accountName}" | actId: ${
          section.accountId || 'unknown'
        }]

SCHEDULED FLOWS (use flowId and pos values exactly as shown):
${
  section.scheduledItemEvents?.length > 0
    ? section.scheduledItemEvents
        .map((event: any, i: number) => {
          // Support both transformed format (from usePlannerMode) and raw
          // FlowEvent (wire fields itemName/itemId/item are protocol keys)
          const name = event.itemName || event.nm || 'Unknown';
          const amount = event.amount || event.amt || 0;
          // date field from transformed format, or extract from dueOn
          const date =
            event.date ||
            (event.dueOn
              ? typeof event.dueOn === 'string'
                ? event.dueOn.split('T')[0]
                : event.dueOn.toISOString().split('T')[0]
              : 'Unknown');
          // Flow id from the transformed request format (its `itemId` key is
          // the request wire contract), or from a nested item object.
          const flowId = event.itemId || event.item?.id || event.id;
          const pos = event.pos ?? 0;
          // bnk from transformed format or nested item
          const bnk = event.bnk || event.item?.bnk;
          // trk from transformed format or nested item
          const trk = event.trk || event.item?.trk;

          return `${i + 1}. ${name} | $${(amount / 100).toFixed(
            2,
          )} | ${date} | flowId:${flowId} | pos:${pos}${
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

    return `TASK: Match bank transactions to scheduled budget flows.

${sectionsText}

=== MATCHING CRITERIA ===

All three criteria are equally important for a confident match:

1. DATE - Transaction must be within tolerance of the scheduled date
   - Weekly flows: ±2 days
   - Bi-weekly flows: ±3 days
   - Monthly flows: ±5 days

2. AMOUNT - Transaction amount must be within tolerance
   - ±$5 OR ±5%, whichever is greater
   - Example: $100 flow matches $95-$105; $20 flow matches $15-$25

3. BNK PATTERN - If the flow has a BNK field, the transaction description must contain it
   - BNK is the merchant/company name extracted from bank transactions when the budget was created
   - Case-insensitive substring match (e.g., BNK "ACME ELECTRIC" matches "ACME ELECTRIC COMPANY PAYMENT")
   - If no BNK field, match on date and amount only

=== FLOW TYPES ===

FIXED FLOWS (no trk flag): Match ONE transaction per scheduled occurrence
- All applicable criteria must align (date, amount, and BNK if present)

TRACKING FLOWS (trk=true): Match ALL transactions in the period by category
- Match by category type (groceries→supermarkets, gas→stations, dining→restaurants)
- Budget amount represents spending limit, not exact match

TRANSFERS: Match debits from source account OR credits to destination account
- ONE match per scheduled occurrence

=== OUTPUT FORMAT ===

[
  {
    "actId": "account_uuid_from_scheduled_flows",
    "events": [
      {
        "flowId": "flow_uuid_from_scheduled_flow",
        "pos": 1,
        "trk": false,
        "matches": [{"hash": "hash_from_transaction"}]
      }
    ]
  }
]

Field abbreviations: actId=account ID, flowId=flow ID, pos=position, trk=tracking

=== CRITICAL RULES ===

1. HASH VALUES ARE SACRED:
   - Copy hash values EXACTLY as shown - character for character
   - Do NOT truncate, combine, generate, or modify hashes
   - BEFORE outputting JSON: Verify EVERY hash in your response exists in the transaction data above
   - If you cannot find a hash, do NOT include that match
   - The system will reject any hash that doesn't match exactly

2. ACCOUNT SEPARATION:
   - Each account section contains transactions from a SEPARATE bank account
   - NEVER match a transaction from one account to a flow belonging to a different account
   - The output must organize matches by the correct account name

3. PREFER OLDER EVENTS: If a transaction could match multiple overlapping events, always match to the OLDEST event first (resolve older scheduled flows before newer ones)

4. ONE TRANSACTION, ONE MATCH: Each transaction can only be matched once - do not match the same transaction to multiple events

5. Empty arrays OK if no confident matches - do not guess

OUTPUT: Your ENTIRE response must be ONLY the JSON array. No analysis, no explanation, no "here is the JSON", no markdown, no code blocks, no backticks. Start with [ and end with ] - nothing before or after.`;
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

  // =====================================================
  // Theme Generation Prompts
  // =====================================================

  /**
   * Style preset descriptions for theme generation.
   */
  private static readonly THEME_STYLE_PRESETS: Record<string, string> = {
    americana: 'Red, white, and blue, stars and stripes, bold and patriotic',
    candyPink: 'Hot pink accents, glamorous, bold and fun with high energy',
    christmas: 'Festive red and green, candy cane stripes, warm and cheerful',
    classic:
      'Traditional look with warm colors, softer edges, and a timeless feel',
    easter: 'Soft pastels, spring greens, lavender and pink, light and fresh',
    fuchsia: 'Fuchsia and pastels, soft pinks, playful and whimsical aesthetic',
    halloween:
      'Orange and black, spooky purples, eerie greens, dark and mysterious',
    mechanic: 'Industrial grays, oil black, metallic accents, rugged and tough',
    minimal:
      'Monochromatic or near-monochromatic, lots of whitespace, ultra-clean',
    modern:
      'Clean, minimal design with sharp edges, subtle shadows, and a professional color palette',
    neon: 'Electric neon colors, glowing accents, dark backgrounds, retro 80s vibes',
    newyears:
      'Midnight black, champagne gold, silver sparkles, elegant and celebratory',
    playful: 'Vibrant colors, rounded corners, and a fun, energetic appearance',
    primary:
      'Bold red, blue, and yellow, simple and striking, classic color theory',
    professional:
      'Corporate feel with muted colors, clean lines, and business-like aesthetics',
    rustic: 'Earthy browns and greens, natural wood tones, warm and organic',
    thanksgiving:
      'Harvest oranges, deep reds, golden yellows, warm autumn browns',
    tropical:
      'Turquoise waters, palm greens, beige sands, warm sunset hues, bright and breezy',
    tuxedo: 'Black and white elegance, high contrast, sophisticated and formal',
    vibrant: 'Bold, saturated colors with high contrast and visual impact',
  };

  /**
   * Get the system context for theme generation.
   */
  static getThemeGenerationSystemContext(): string {
    return `You are a UI/UX designer creating color themes. Generate a complete theme with light and dark variants.

CRITICAL OUTPUT RULES:
- Your ENTIRE response must be ONLY the JSON object - nothing else
- Do NOT include any explanation, analysis, or commentary
- Do NOT use markdown code blocks or backticks
- Do NOT create a downloadable file or artifact
- Start your response with { and end with }`;
  }

  /**
   * Generate theme creation prompt with design guidelines.
   * The prompt explains what each field is for - the JSON schema (if included) defines the structure.
   */
  static generateThemePrompt(description: string, preset?: string): string {
    // Build theme description from preset and/or user description
    const presetDesc = preset ? this.THEME_STYLE_PRESETS[preset] : '';
    const userDesc = description?.trim() || '';

    let themeDescription: string;
    if (presetDesc && userDesc) {
      themeDescription = `${presetDesc}. Additional details: ${userDesc}`;
    } else if (presetDesc) {
      themeDescription = presetDesc;
    } else {
      themeDescription = userDesc || 'A clean, modern theme';
    }

    return `Generate a complete UI color theme with light and dark variants.

COLOR PURPOSES:
- primary/primaryContrast/primaryShade/primaryTint: Main action buttons, links, active states
- secondary/secondaryContrast: Secondary buttons, less prominent actions
- tertiary/tertiaryContrast: Accent color for highlights, badges
- success/successContrast: Positive actions, confirmations, completed states
- warning/warningContrast: Caution states, pending actions
- danger/dangerContrast: Destructive actions, errors, delete buttons
- info/infoContrast: Informational messages, help text
- background: Main page background color
- backgroundAlt: Slightly different background for sections/cards
- surface: Card/panel backgrounds, elevated content
- surfaceAlt: Alternative surface for nested cards
- text: Primary text color (must contrast with background)
- textSecondary: Less prominent text, labels
- textMuted: Disabled text, placeholders
- textInverse: Text on dark/colored backgrounds
- border: Default border color for inputs, dividers
- borderLight: Subtle borders, separators
- borderFocus: Input focus ring color (usually matches primary)
- palette: Array of 8-12 distinct colors for charts, category icons, account badges (avoid greens)
- income: Green shade for income categories (always green, even in themed designs)

GRID COLORS (for data tables - rows and columns are configured independently):
- row: Base row background (always provide a solid color, NOT "transparent")
- rowAlt: Alternate row background (different color = alternating rows; same as row = uniform rows)
- col: Base column/header background (always provide a solid color, NOT "transparent")
- colAlt: Alternate column background (different color = alternating columns; same as col = uniform columns)
- rowBorder/colBorder: Optional borders between rows/columns
IMPORTANT: row and col must be solid colors (not "transparent") because hover effects use color-mix().
Combinations (choose colors that fit the theme):
- Alternating rows, uniform columns: row≠rowAlt, col=colAlt
- Uniform rows, alternating columns: row=rowAlt, col≠colAlt
- Both alternating: row≠rowAlt, col≠colAlt
- Both uniform: row=rowAlt, col=colAlt

TYPOGRAPHY (Two font categories):
- heading: Font for headers, card titles, page titles
- body: Font for labels, descriptions, general UI text, AND data/numbers

FONTS - MUST match the theme style! You can use ANY Google Font - examples by theme:
- Egyptian/ancient themes: Papyrus, Noto Sans Egyptian Hieroglyphs, Cinzel, IM Fell English
- Medieval/fantasy themes: MedievalSharp, Uncial Antiqua, Almendra, Cinzel Decorative
- Retro/80s/gaming themes: Press Start 2P, Pixelify Sans, VT323, Silkscreen, Orbitron
- Western/rustic themes: Rye, Vast Shadow, Bree Serif, Alfa Slab One
- Elegant/luxury themes: Playfair Display, Cormorant Garamond, Libre Baskerville, Cinzel
- Modern/minimal themes: Inter, Roboto, Open Sans, Poppins, Montserrat
- Playful/fun themes: Pacifico, Fredoka, Bubblegum Sans, Chewy, Patrick Hand
- Tech/futuristic themes: Orbitron, Exo 2, Rajdhani, Audiowide, Share Tech
- Holiday themes: Mountains of Christmas (Christmas), Creepster (Halloween)
- Japanese themes: Noto Sans JP, Kosugi Maru, Sawarabi Gothic
- Handwritten themes: Dancing Script, Caveat, Kalam, Indie Flower

System fonts (fallback only - prefer Google Fonts for themed designs):
- system-ui: Use only for generic/minimal themes

CRITICAL FONT RULES:
1. ALWAYS choose fonts that reinforce the theme - fonts are as important as colors!
2. An "Egypt" theme MUST use Egyptian-style fonts, not generic sans-serif
3. Heading font can be decorative/display style for maximum impact
4. Body font should be readable but STILL thematic (use the same font family or a complementary one)
5. Don't default to system-ui or Roboto unless the theme is explicitly modern/minimal

DESIGN RULES:
- Colors can be hex (#RRGGBB, #RRGGBBAA), CSS names (coral, pink), rgb/rgba, or hsl/hsla
- Contrast colors (e.g., primaryContrast) must be readable on their base color
- Dark mode: Use tinted backgrounds (not pure #000000) to match theme mood
- Light mode: Avoid pure white (#FFFFFF) for backgrounds - use slight tints
- Grid row/col MUST be solid colors (never "transparent") - hover effects depend on this
- Grid alternating colors (row vs rowAlt, col vs colAlt) can be subtle OR dramatic based on theme
- Palette colors should be visually distinct from each other

THEME STYLE: ${themeDescription}

OUTPUT: Your ENTIRE response must be ONLY the JSON object. No analysis, no explanation, no "here is the theme", no markdown, no code blocks, no backticks. Start with { and end with } - nothing before or after.`;
  }

  /**
   * Get the JSON schema for AI theme generation validation.
   * Only included in BYOAI prompts (not integrated AI which uses structured outputs).
   * Dynamically generated from the Zod schema to stay in sync.
   */
  static getThemeJsonSchema(): string {
    const jsonSchema = toJSONSchema(ThemeDataRawSchema);
    const cleanedSchema = this.removeAdditionalProperties(jsonSchema);
    return `=== JSON SCHEMA (your response MUST validate against this) ===

${JSON.stringify(cleanedSchema, null, 2)}`;
  }

  /**
   * Generate theme prompt with system context and JSON schema.
   * Use for user-provided AI (BYOAI) where system messages aren't available.
   */
  static generateThemePromptWithContext(
    description: string,
    preset?: string,
  ): string {
    const systemContext = this.getThemeGenerationSystemContext();
    const basePrompt = this.generateThemePrompt(description, preset);
    const jsonSchema = this.getThemeJsonSchema();

    return `${systemContext}

---

${basePrompt}

${jsonSchema}`;
  }
}
