import { 
  backupDataSchema, 
  type ValidatedBackupData
} from '@/services/BackupValidationSchema';
import { 
  getBackupSchemaPrompt,
  getBackupSchemaReminders 
} from '@/services/BackupValidationSchemaString';

// Color theme options for budget generation
export type ColorTheme = 'vibrant' | 'pastel' | 'dark' | 'earth' | 'ocean' | 'sunset';

export interface ColorThemeConfig {
  name: string;
  description: string;
  examples: Array<{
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
      { text: '#FFFFFF', background: '#00AA00', description: 'White on Green' },
      { text: '#FFFFFF', background: '#8800FF', description: 'White on Purple' },
      { text: '#000000', background: '#FFD700', description: 'Black on Gold' },
      { text: '#FFFFFF', background: '#FF0044', description: 'White on Red' },
      { text: '#000000', background: '#00FFAA', description: 'Black on Aqua' },
      { text: '#FFFFFF', background: '#FF6600', description: 'White on Orange' },
      { text: '#000000', background: '#FFFF00', description: 'Black on Yellow' },
      { text: '#FFFFFF', background: '#FF00AA', description: 'White on Magenta' },
      { text: '#FFFFFF', background: '#00CCFF', description: 'White on Cyan' },
      { text: '#000000', background: '#B3FF00', description: 'Black on Lime' },
      { text: '#FFFFFF', background: '#6600CC', description: 'White on Violet' }
    ]
  },
  pastel: {
    name: 'Pastel',
    description: 'Soft colors with strong contrast',
    examples: [
      { text: '#2C3E50', background: '#FFE5E5', description: 'Dark on Soft Pink' },
      { text: '#1B4F72', background: '#E5F4FF', description: 'Navy on Soft Blue' },
      { text: '#145A32', background: '#E8F8E8', description: 'Forest on Mint' },
      { text: '#7D3C98', background: '#F4E5FF', description: 'Purple on Lavender' },
      { text: '#B85450', background: '#FFF5E5', description: 'Rust on Cream' },
      { text: '#2E86AB', background: '#FFE5CC', description: 'Teal on Peach' },
      { text: '#6C5B7B', background: '#FFE8F7', description: 'Plum on Pink' },
      { text: '#355C7D', background: '#FFF8DC', description: 'Blue on Cornsilk' },
      { text: '#8B4513', background: '#E5F2FF', description: 'Brown on Sky' },
      { text: '#2F4F4F', background: '#F0FFF0', description: 'Slate on Honeydew' }
    ]
  },
  dark: {
    name: 'Dark',
    description: 'Deep, rich colors with light text',
    examples: [
      { text: '#FFFFFF', background: '#1A1A2E', description: 'White on Dark Blue' },
      { text: '#FFFFFF', background: '#16213E', description: 'White on Navy' },
      { text: '#FFD700', background: '#0F3460', description: 'Gold on Deep Blue' },
      { text: '#00FF88', background: '#2D2D2D', description: 'Mint on Charcoal' },
      { text: '#FF6B6B', background: '#1E1E1E', description: 'Coral on Black' },
      { text: '#FFE66D', background: '#4A0080', description: 'Yellow on Purple' },
      { text: '#4ECDC4', background: '#292929', description: 'Teal on Dark Gray' },
      { text: '#FF8C94', background: '#3E3E3E', description: 'Pink on Gray' },
      { text: '#95E1D3', background: '#3C3C3C', description: 'Mint on Dark' },
      { text: '#FFA502', background: '#2F2F2F', description: 'Orange on Dark' }
    ]
  },
  earth: {
    name: 'Earth Tones',
    description: 'Natural colors with strong contrast',
    examples: [
      { text: '#FFFFFF', background: '#8B4513', description: 'White on Saddle Brown' },
      { text: '#FFFFFF', background: '#556B2F', description: 'White on Olive' },
      { text: '#000000', background: '#DEB887', description: 'Black on Burlywood' },
      { text: '#FFFFFF', background: '#A0522D', description: 'White on Sienna' },
      { text: '#000000', background: '#F4A460', description: 'Black on Sandy' },
      { text: '#FFFFFF', background: '#704214', description: 'White on Sepia' },
      { text: '#000000', background: '#D2B48C', description: 'Black on Tan' },
      { text: '#FFFFFF', background: '#8B7355', description: 'White on Wheat Brown' },
      { text: '#FFFFFF', background: '#6B4423', description: 'White on Umber' },
      { text: '#000000', background: '#FFDEAD', description: 'Black on Navajo' }
    ]
  },
  ocean: {
    name: 'Ocean',
    description: 'Marine colors with high contrast',
    examples: [
      { text: '#FFFFFF', background: '#006994', description: 'White on Ocean Blue' },
      { text: '#FFFFFF', background: '#0077BE', description: 'White on Sea Blue' },
      { text: '#000000', background: '#87CEEB', description: 'Black on Sky Blue' },
      { text: '#FFFFFF', background: '#4682B4', description: 'White on Steel Blue' },
      { text: '#000000', background: '#00CED1', description: 'Black on Turquoise' },
      { text: '#FFFFFF', background: '#20B2AA', description: 'White on Light Sea' },
      { text: '#FFFFFF', background: '#2E8B57', description: 'White on Sea Green' },
      { text: '#000000', background: '#AFEEEE', description: 'Black on Pale Turquoise' },
      { text: '#FFFFFF', background: '#008B8B', description: 'White on Dark Cyan' },
      { text: '#FFFFFF', background: '#191970', description: 'White on Midnight Blue' }
    ]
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
      { text: '#FFFFFF', background: '#8B008B', description: 'White on Dark Magenta' }
    ]
  }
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
    const examples = themeConfig.examples
      .map(ex => `  * ${ex.description}: text ${ex.text} with background ${ex.background}`)
      .join('\n');
    
    return `CATEGORY COLOR THEME: ${themeConfig.name}
- ${themeConfig.description}
- Use these color combinations:
${examples}
- IMPORTANT: Use a DIFFERENT color combination for EACH category
- Rotate through all available colors - DO NOT reuse the same combination
- All categories must use colors from this theme
- Ensure high contrast between text (clr) and background (bg)`;
  }

  generateAnalysisPrompt(transactionText: string, colorTheme: ColorTheme = 'vibrant'): string {
    const currentDate = new Date().toISOString().split('T')[0];
    const colorInstructions = this.getColorThemeInstructions(colorTheme);
    
    return `Analyze these bank transactions and create a complete budget backup that validates against the Zod schema below.

Transactions to analyze:
${transactionText}

=== ZOD SCHEMA YOUR OUTPUT MUST VALIDATE AGAINST ===
${getBackupSchemaPrompt()}

=== CRITICAL REMINDERS ===
${getBackupSchemaReminders()}

Set these specific values:
- version: "1.0.0"
- backupDate: "${currentDate}T00:00:00.000Z"
- backupType: "complete"
- budget.cur: "USD" (or detect from transactions)
- budget.x: false

Create at minimum:
- 1 account (e.g., "Main Checking")
- Income category (typ="I", nm="Income") with subcategories like "Salary", "Freelance" if multiple income sources detected
- Top-level expense categories (typ="E"): Housing, Transportation, Food, Entertainment, Healthcare, Shopping

CATEGORY REQUIREMENTS - ALL CATEGORIES MUST HAVE:
- icn: Icon from valid_icons list (contextually relevant)
- clr: Text color as 6-digit hex
- bg: Background color as 6-digit hex (complementary to clr)

${colorInstructions}

REQUIRED CATEGORIES & SUBCATEGORIES:
- Create a separate top-level "Insurance" category (typ="E") for ALL insurance types
- Top-level categories: Housing, Transportation, Food, Entertainment, Healthcare, Shopping, Insurance, Financial
- Subcategories (use "par" field to reference parent category name):
  * Under "Housing": "Rent/Mortgage", "Utilities", "Maintenance"
  * Under "Transportation": "Gas", "Car Payment", "Maintenance", "Public Transit"
  * Under "Food": "Groceries", "Dining Out", "Coffee"
  * Under "Entertainment": "Streaming Services", "Movies", "Hobbies"
  * Under "Shopping": "Clothing", "Electronics", "General"
  * Under "Healthcare": "Medical Care", "Medications", "Health Services"
  * Under "Insurance": "Life Insurance", "Auto Insurance", "Home/Renters Insurance", "Health Insurance"
  * Under "Financial": "Loans", "Credit Cards", "Banking Fees", "Transfers"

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

TRANSACTION GROUPING:
- Combine all grocery purchases into ONE weekly "Groceries" budget item
- Combine all gas/fuel purchases into ONE weekly/biweekly "Gas" budget item  
- Combine all restaurant/dining into ONE weekly "Dining Out" budget item
- Average amounts across multiple occurrences to find typical spending
- NO ONE-TIME ITEMS - the budget is for planning future expenses
- NEVER USE BRAND NAMES in the "des" (description) field - use generic descriptions only
  * Use: "Mobile phone service", "Credit card payment", "Internet service"
  * Not: Company or brand names
- The "bnk" field is for brand/bank statement names, "des" is for generic descriptions

=== OUTPUT FORMAT ===
IMPORTANT: Return ONLY the raw JSON object. 
- DO NOT include any text before or after the JSON
- DO NOT wrap the JSON in triple backticks or any code formatting
- DO NOT include "json" or any other language identifier  
- DO NOT provide explanations, analysis, or commentary
- ONLY output the JSON object that starts with { and ends with }

The response must be valid JSON that can be directly parsed by JSON.parse().`;
  }

  validateAIResponse(response: string): { data: ValidatedBackupData | null; errors?: string[] } {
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
          cleanedResponse = cleanedResponse.substring(jsonStartIndex, jsonEndIndex + 1);
        }
      }

      const parsed = JSON.parse(cleanedResponse);
      
      // Validate using the backup data schema
      const result = backupDataSchema.safeParse(parsed);
      
      if (!result.success) {
        console.error('AI response validation failed:', result.error.issues);
        
        // Format errors for user display
        const errors = result.error.issues.map(issue => {
          const path = issue.path.join(' > ');
          let message = issue.message;
          
          // Add more helpful context for common errors
          if (issue.message === 'Start date must match one of the selected days/dates for recurring schedules') {
            message += '. Check that beg date day-of-week matches dys array for weekly, or day-of-month matches dts array for monthly.';
          }
          
          return path ? `${path}: ${message}` : message;
        });
        
        return { data: null, errors };
      }
      
      // Don't correct dates here - let the restore service handle it
      // This ensures consistency with direct restore feature
      // The BackupRestoreService.executeRestore will apply date corrections
      
      // Store the validated backup for later use
      this.lastValidatedBackup = result.data;
      
      return { data: result.data };
    } catch (error) {
      console.error('Failed to parse AI response:', error);
      return { 
        data: null, 
        errors: [`Failed to parse JSON: ${error instanceof Error ? error.message : 'Unknown error'}`]
      };
    }
  }

  // Store the last validated backup for access by other components
  private lastValidatedBackup: ValidatedBackupData | null = null;
  
  getLastValidatedBackup(): ValidatedBackupData | null {
    return this.lastValidatedBackup;
  }
  
  private isValidBudgetItem(item: any): boolean {
    return (
      item &&
      typeof item === 'object' &&
      typeof item.name === 'string' &&
      typeof item.bankStatementName === 'string' &&
      typeof item.amount === 'number' &&
      typeof item.isIncome === 'boolean' &&
      typeof item.category === 'string' &&
      item.name.length > 0 &&
      item.amount > 0
    );
  }

  private validateFrequency(freq: any): 'once' | 'weekly' | 'biweekly' | 'monthly' | 'yearly' {
    const valid = ['once', 'weekly', 'biweekly', 'monthly', 'yearly'];
    const frequency = String(freq).toLowerCase();
    return valid.includes(frequency) ? frequency as any : 'monthly';
  }

  private validateDate(date: any): string {
    try {
      const parsed = new Date(date);
      if (isNaN(parsed.getTime())) {
        // Default to first of next month
        const next = new Date();
        next.setMonth(next.getMonth() + 1);
        next.setDate(1);
        return next.toISOString().split('T')[0];
      }
      return parsed.toISOString().split('T')[0];
    } catch {
      const next = new Date();
      next.setMonth(next.getMonth() + 1);
      next.setDate(1);
      return next.toISOString().split('T')[0];
    }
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
2. Expected item events from the last month with their details

Your task is to intelligently match bank transactions to the expected events based on:
- Item name (nm) matching transaction description
- Bank name (bnk) matching transaction description (highest priority)
- Date proximity (within 40% of expected interval)
- Amount similarity (within 50% tolerance)

Bank Transactions:
${transactionText}

Expected Item Events (Last Month):
${JSON.stringify(itemEvents, null, 2)}

Matching Rules:
1. BANK NAME (bnk): If event's bnk field matches transaction description = 95% confidence
2. NAME + DATE: If item name appears in transaction AND date within 40% of interval = 85% confidence
3. AMOUNT + DATE: If amounts within 50% AND dates within proximity = 70% confidence
4. FUZZY: Partial name matches = 60% confidence

Return ONLY a JSON array of matches:
[
  {
    "itemEvent": {
      "itemId": "abc123",
      "itemName": "Streaming Service",
      "bnk": "[streaming service name]",
      "amount": 15.99,
      "date": "2025-01-15"
    },
    "transaction": {
      "date": "01/15/2025",
      "description": "[STREAMING SERVICE TRANSACTION]",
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
              date: String(item.itemEvent.date)
            },
            transaction: {
              date: String(item.transaction.date),
              description: String(item.transaction.description),
              amount: Number(item.transaction.amount),
              index: Number(item.transaction.index)
            },
            confidence: Math.min(100, Math.max(0, Number(item.confidence) || 50)),
            matchType: this.validateMatchType(item.matchType)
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

  private validateMatchType(type: any): 'exact_name' | 'bank_name' | 'amount_date' | 'fuzzy' {
    const valid = ['exact_name', 'bank_name', 'amount_date', 'fuzzy'];
    const matchType = String(type).toLowerCase();
    return valid.includes(matchType) ? matchType as any : 'fuzzy';
  }
}