/**
 * Prompt Generation Service
 *
 * Centralizes all AI prompt generation logic for different modes and use cases.
 * This follows the Single Responsibility Principle and makes prompts easily
 * testable and maintainable.
 */

import { TransactionAnalysisService, type ColorTheme } from './TransactionAnalysisService';

interface FileSection {
  fileName: string;
  accountName: string;
  content: string;
}

interface PlannerFileSection extends FileSection {
  accountId?: string;
  scheduledItems: any[];
}

export class PromptGenerationService {
  /**
   * Generate a budget creation prompt from transaction data
   */
  static generateBudgetPrompt(
    transactionText: string,
    colorTheme: ColorTheme,
    budgetName: string,
    currency: string,
    fileSections: FileSection[]
  ): string {
    // Import the schema generation from TransactionAnalysisService
    const service = TransactionAnalysisService.getInstance();

    // Build the prompt using the correct schema format
    return service.generateAnalysisPrompt(
      transactionText,
      colorTheme,
      budgetName,
      currency,
      fileSections.map(section => ({
        fileName: section.fileName,
        accountName: section.accountName,
        content: section.content
      }))
    );
  }

  /**
   * Generate an account import prompt for existing budget
   */
  static generateAccountImportPrompt(
    transactionText: string,
    colorTheme: ColorTheme,
    existingBudgetName: string,
    currency: string,
    fileSections: FileSection[]
  ): string {
    const combinedTransactions = fileSections
      .map(section => `
=== ${section.accountName} (from ${section.fileName}) ===
${section.content}
`)
      .join('\n');

    return `You are a financial budget assistant. Analyze the following bank transaction data to import new accounts into an existing budget.

EXISTING BUDGET:
- Name: "${existingBudgetName}"
- Currency: ${currency}
- Icon Theme: ${colorTheme}

NEW BANK TRANSACTIONS TO ANALYZE:
${combinedTransactions}

INSTRUCTIONS:
1. Identify all transactions from these new accounts
2. Detect recurring patterns that aren't already in the budget
3. Create new account entries for each bank account
4. Add any new recurring items found
5. Maintain consistency with the existing budget structure

Return a JSON object with new accounts and items to add:
{
  "accounts": [
    {
      "nm": "New Account Name",
      "type": "checking" | "savings",
      "balance": 0,
      "includeInTotal": true
    }
  ],
  "items": [
    {
      "nm": "New Item Name",
      "catId": "existing-category-id",
      "acctId": "new-account-id",
      "amt": amount_in_cents,
      "type": "income" | "expense",
      "schedule": {
        "type": "monthly" | "weekly" | "biweekly",
        "dts": [day_numbers],
        "startDate": "${new Date().toISOString().split('T')[0]}"
      }
    }
  ]
}`;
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