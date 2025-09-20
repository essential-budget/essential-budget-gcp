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
      `${index + 1}. ${item.itemName || item.nm || 'Unknown'} - Amount: $${((item.amount || item.amt || 0) / 100).toFixed(2)} - Date: ${item.date} - ItemID: ${item.itemId} - Position: ${item.pos}${item.trk ? ' - TRACKS SPENDING (trk=true)' : ''}`
    ).join('\n')
  : 'No scheduled items found for this account'}

BANK TRANSACTIONS FOR ${section.accountName}:
File: ${section.fileName}
${section.content}
`).join('\n\n');

    const exampleStructure = accountSections.length > 1
      ? `,\n  ${accountSections.slice(1).map(s => `"${s.accountName}": []`).join(',\n  ')}`
      : '';

    return `🎯 TRANSACTION MATCHING TASK
Analyze bank transactions and match them to scheduled budget items for each account.

${sectionsText}

===========================================================================
🚨 CRITICAL: UNDERSTAND THE TWO TYPES OF BUDGET ITEMS
===========================================================================

1️⃣ FIXED PAYMENT ITEMS (no "TRACKS SPENDING" label):
   - These are single, fixed-amount transactions (rent, salary, subscriptions)
   - Match ONLY ONE transaction per scheduled occurrence
   - Look for exact or near-exact amount matches
   - Examples:
     * "Netflix" scheduled for $15.99 → Match ONE Netflix charge
     * "Rent" scheduled for $2000 → Match ONE rent payment
     * "Bi-weekly Paycheck" → Match ONE paycheck deposit

2️⃣ TRACKING ITEMS (marked with "TRACKS SPENDING (trk=true)"):
   - These accumulate MULTIPLE transactions toward a budget amount
   - Match ALL relevant transactions to the SAME tracking item
   - The scheduled amount is a BUDGET, not an expected transaction amount
   - Examples:
     * "Groceries" with trk=true → Match ALL grocery store transactions:
       - Walmart Grocery $45.23 → matches "Groceries"
       - Kroger $67.89 → matches "Groceries"
       - Whole Foods $123.45 → matches "Groceries"
       ALL match the SAME "Groceries" item
     * "Gas" with trk=true → Match ALL gas station transactions:
       - Shell $45.00 → matches "Gas"
       - Chevron $52.34 → matches "Gas"
       - BP $38.90 → matches "Gas"
       ALL match the SAME "Gas" item

===========================================================================
MATCHING RULES
===========================================================================

IMPORTANT QUALITY STANDARDS:
• ONLY return matches you are CONFIDENT about
• It is PERFECTLY ACCEPTABLE to return no matches (empty arrays)
• Do NOT force matches just to provide results
• When in doubt, DO NOT include the match
• Accuracy is paramount - better to have NO matches than WRONG matches

FOR FIXED PAYMENT ITEMS (no tracking):
1. Amount must be within $5 of scheduled amount
2. Date must be within 3 days of scheduled date
3. Merchant/description should match the item name or description
4. Match ONLY ONE transaction per scheduled occurrence

FOR TRACKING ITEMS (trk=true):
1. Ignore the scheduled amount (it's a budget, not a transaction amount)
2. Match by merchant category/type:
   - Groceries: Match ALL grocery stores, supermarkets, food markets
   - Gas: Match ALL gas stations, fuel purchases
   - Dining: Match ALL restaurants, cafes, food delivery
   - Shopping: Match ALL retail stores, online shopping
   - Entertainment: Match ALL movies, events, activities
3. Date matching is flexible - match transactions throughout the period
4. Match MULTIPLE transactions to the SAME tracking item

===========================================================================
MERCHANT PATTERN MATCHING EXAMPLES
===========================================================================

GROCERIES (if "Groceries" has trk=true, match ALL of these):
- WALMART GROCERY, KROGER, SAFEWAY, WHOLE FOODS, TARGET GROCERY
- Any transaction with "GROCERY", "SUPERMARKET", "MARKET", "FOODS"

GAS/FUEL (if "Gas" has trk=true, match ALL of these):
- SHELL, CHEVRON, BP, EXXON, MOBIL, CITGO, MARATHON
- Any transaction with "GAS", "FUEL", "PETROLEUM", "STATION"

DINING (if "Dining Out" has trk=true, match ALL of these):
- MCDONALD'S, STARBUCKS, CHIPOTLE, DOORDASH, UBER EATS
- Any transaction with "RESTAURANT", "CAFE", "PIZZA", "FOOD"

===========================================================================
OUTPUT FORMAT
===========================================================================

Return a JSON object with arrays of matches for each account.
CRITICAL: For tracking items, you can have MANY transactions matching the SAME itemId!

{
  "${accountSections[0]?.accountName || 'Account'}": [
    {
      "itemId": "the_item_id_from_scheduled_expense",
      "pos": position_number_from_scheduled_expense,
      "transaction": "the full matching transaction line from the bank file"
    },
    // For tracking items, multiple entries with the SAME itemId:
    {
      "itemId": "groceries-item-id",  // Same ID as above if both are groceries
      "pos": 5,
      "transaction": "10/15/2024  KROGER #123  -$67.89"
    },
    {
      "itemId": "groceries-item-id",  // Same ID again for another grocery transaction
      "pos": 5,
      "transaction": "10/18/2024  WHOLE FOODS  -$123.45"
    }
  ]${exampleStructure}
}

FINAL REMINDERS:
- Tracking items (trk=true) should have MULTIPLE matches with the SAME itemId
- Fixed items should have only ONE match per scheduled occurrence
- Include ONLY high-confidence matches - no guessing!
- Empty arrays [] are the CORRECT and EXPECTED result when no valid matches exist
- This is NOT a game or competition - only return GENUINELY ACCURATE matches
- Zero matches is better than incorrect matches${budgetCurrency ? `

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