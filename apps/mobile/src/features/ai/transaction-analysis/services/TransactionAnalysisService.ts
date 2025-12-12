import {
  aiBudgetDataSchema,
  type ValidatedBackupData,
  extractJsonFromAIResponse,
} from '@my-eb-app/shared';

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

  validateAIResponse(
    response: string,
    expectedAccountNames?: string[],
    expectedBudgetName?: string,
    expectedCurrency?: string,
  ): {
    data: ValidatedBackupData | null;
    errors?: string[];
  } {
    try {
      // Extract JSON from response (strips markdown code blocks and text before/after)
      const cleanedResponse = extractJsonFromAIResponse(response);
      const parsed = JSON.parse(cleanedResponse);

      // Validate using the AI budget schema (more flexible, accepts null for optional fields)
      const result = aiBudgetDataSchema.safeParse(parsed);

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

      // Note: Sort values are NOT added here. The backend import mechanism
      // will handle assigning proper sort values when creating the budget.
      // Adding sort values here causes validation failures because the schema
      // doesn't expect these fields in the AI response.

      // Handle duplicate item names across accounts
      // Cast to ValidatedBackupData - the AI schema normalizes nulls to undefined,
      // making the data compatible with the backup schema structure
      const backupCompatibleData = validatedData as unknown as ValidatedBackupData;
      this.handleDuplicateItemNames(backupCompatibleData);

      return { data: backupCompatibleData };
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

  /**
   * Detects duplicate item names across different accounts and suffixes them with account names.
   * For example, if there are two "Groceries" items in different accounts, they become:
   * "Groceries - Chase Checking" and "Groceries - Wells Fargo Checking"
   */
  private handleDuplicateItemNames(validatedData: ValidatedBackupData): void {
    // Create a map to track item names and their occurrences across accounts
    const itemNameOccurrences = new Map<
      string,
      Array<{ item: any; accountName: string }>
    >();

    // Build a map of account IDs to account names for quick lookup
    const accountMap = new Map<string, string>();
    validatedData.accounts.forEach((account) => {
      accountMap.set(account.nm, account.nm); // Using nm as both key and value since items reference by act
    });

    // Track all items and their associated accounts
    validatedData.items.forEach((item) => {
      const itemName = item.nm;
      const accountName = item.act || 'Unknown Account';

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
        const uniqueAccounts = new Set(occurrences.map((o) => o.accountName));

        // If items with the same name exist in different accounts, suffix them
        if (uniqueAccounts.size > 1) {
          console.log(
            `[TransactionAnalysisService] Found duplicate item name "${originalName}" across ${uniqueAccounts.size} accounts`,
          );

          occurrences.forEach(({ item, accountName }) => {
            const newName = `${originalName} - ${accountName}`;
            console.log(`  Renaming: "${item.nm}" → "${newName}"`);
            item.nm = newName;
          });
        }
      }
    });
  }
}
