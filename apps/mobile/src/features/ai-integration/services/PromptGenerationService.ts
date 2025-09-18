/**
 * Prompt Generation Service
 *
 * Centralizes all AI prompt generation logic for different modes and use cases.
 * This follows the Single Responsibility Principle and makes prompts easily
 * testable and maintainable.
 */

import type { ColorTheme } from './TransactionAnalysisService';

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
    const combinedTransactions = fileSections
      .map(section => `
=== ${section.accountName} (from ${section.fileName}) ===
${section.content}
`)
      .join('\n');

    return `You are a financial budget assistant. Analyze the following bank transaction data and create a structured budget.

BUDGET REQUIREMENTS:
- Name: "${budgetName}"
- Currency: ${currency}
- Icon Theme: ${colorTheme}

BANK TRANSACTIONS:
${combinedTransactions}

INSTRUCTIONS:
1. Identify all recurring transactions (monthly, weekly, bi-weekly, etc.)
2. Categorize expenses (Housing, Utilities, Transportation, Food, Entertainment, etc.)
3. Detect income sources and their frequency
4. Ignore one-time purchases unless they appear to be recurring
5. Create meaningful item names based on merchant/description
6. Set appropriate schedules based on transaction patterns
7. Use the ${colorTheme} theme for category icons

Return a JSON object that follows this exact structure:
{
  "version": "3.0",
  "budget": {
    "nm": "${budgetName}",
    "cur": "${currency}",
    "bmo": 1,
    "ai": true,
    "int": true
  },
  "accounts": [
    {
      "nm": "Account Name",
      "type": "checking" | "savings",
      "balance": 0,
      "includeInTotal": true
    }
  ],
  "categories": [
    {
      "nm": "Category Name",
      "icon": "icon-name",
      "color": "#hexcolor",
      "bgt": 0,
      "srt": 0
    }
  ],
  "items": [
    {
      "nm": "Item Name",
      "catId": "category-id",
      "acctId": "account-id",
      "amt": amount_in_cents,
      "type": "income" | "expense",
      "schedule": {
        "type": "monthly" | "weekly" | "biweekly",
        "dts": [day_numbers],
        "startDate": "${new Date().toISOString().split('T')[0]}"
      }
    }
  ]
}

IMPORTANT:
- All amounts must be in cents (multiply dollar amounts by 100)
- Schedule dates (dts) are day numbers: 1-31 for monthly, 1-7 for weekly
- Use value 32 for "last day of month" in monthly schedules
- Category and account IDs must be unique
- All items must reference valid category and account IDs`;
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
   */
  static generatePlannerMatchingPrompt(
    accountSections: PlannerFileSection[]
  ): string {
    const sectionsText = accountSections.map(section => `
ACCOUNT: ${section.accountName}
=================================

UPCOMING SCHEDULED ITEMS (Top 100 across all accounts):
${section.scheduledItems.length > 0
  ? section.scheduledItems.map((item: any, index: number) =>
      `${index + 1}. ${item.itemName || item.nm || 'Unknown'} - Amount: $${((item.amount || item.amt || 0) / 100).toFixed(2)} - Date: ${item.date} - ItemID: ${item.itemId} - Position: ${item.pos}`
    ).join('\n')
  : 'No scheduled items found'}

BANK TRANSACTIONS FOR ${section.accountName}:
File: ${section.fileName}
${section.content}
`).join('\n\n');

    const exampleStructure = accountSections.length > 1
      ? `,\n  ${accountSections.slice(1).map(s => `"${s.accountName}": []`).join(',\n  ')}`
      : '';

    return `Please analyze these bank transactions and match them to scheduled expenses for each account.

${sectionsText}

INSTRUCTIONS:
Match bank transactions to ANY scheduled expense (regardless of account) based on:
1. Transaction amount (allow for small variations up to $5)
2. Transaction date (within 3 days of scheduled date)
3. Merchant/description patterns

Return a JSON object with an array of matches for each account:
{
  "${accountSections[0]?.accountName || 'Account'}": [
    {
      "itemId": "the_item_id_from_scheduled_expense",
      "pos": position_number_from_scheduled_expense,
      "transaction": "the full matching transaction line from the bank file"
    }
  ]${exampleStructure}
}

Only include high-confidence matches. If no matches for an account, use empty array.`;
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