import {
  backupDataSchema,
  type ValidatedBackupData,
} from '@my-eb-app/shared';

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
      const result = backupDataSchema.safeParse(parsed);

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
        (category as any).sort = index;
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
        const typeA = categoryTypeMap.get(a.cat) || 'E';
        const typeB = categoryTypeMap.get(b.cat) || 'E';

        // First sort by type (I before E)
        if (typeA !== typeB) {
          return typeA === 'I' ? -1 : 1;
        }

        // Then sort by category name
        if (a.cat !== b.cat) {
          return a.cat.localeCompare(b.cat);
        }

        // Finally sort by item name
        return a.nm.localeCompare(b.nm);
      });

      // Assign sequential sort values
      validatedData.items.forEach((item, index) => {
        (item as any).sort = index;
      });

      console.log(
        '[TransactionAnalysisService] Items sorted and sort values assigned:',
        {
          totalItems: validatedData.items.length,
          incomeItems: validatedData.items.filter(
            (item) => categoryTypeMap.get(item.cat) === 'I',
          ).length,
          expenseItems: validatedData.items.filter(
            (item) => categoryTypeMap.get(item.cat) === 'E',
          ).length,
        },
      );

      // Handle duplicate item names across accounts
      this.handleDuplicateItemNames(validatedData);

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

  /**
   * Detects duplicate item names across different accounts and suffixes them with account names.
   * For example, if there are two "Groceries" items in different accounts, they become:
   * "Groceries - Chase Checking" and "Groceries - Wells Fargo Checking"
   */
  private handleDuplicateItemNames(validatedData: ValidatedBackupData): void {
    // Create a map to track item names and their occurrences across accounts
    const itemNameOccurrences = new Map<string, Array<{ item: any; accountName: string }>>();

    // Build a map of account IDs to account names for quick lookup
    const accountMap = new Map<string, string>();
    validatedData.accounts.forEach(account => {
      accountMap.set(account.nm, account.nm); // Using nm as both key and value since items reference by act
    });

    // Track all items and their associated accounts
    validatedData.items.forEach(item => {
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
}
