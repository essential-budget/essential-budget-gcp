import { 
  backupDataSchema, 
  type ValidatedBackupData
} from '@/services/BackupValidationSchema';
import { 
  BACKUP_VALIDATION_SCHEMA_STRING,
  AI_BUDGET_CREATION_INSTRUCTIONS 
} from '@/services/BackupValidationSchemaString';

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

  generateAnalysisPrompt(transactionText: string): string {
    const currentDate = new Date().toISOString().split('T')[0];
    
    return `Analyze these bank transactions and create a complete budget backup that validates against the Zod schema below.

Transactions to analyze:
${transactionText}

=== ZOD SCHEMA YOUR OUTPUT MUST VALIDATE AGAINST ===
${BACKUP_VALIDATION_SCHEMA_STRING}

=== ADDITIONAL INSTRUCTIONS ===
${AI_BUDGET_CREATION_INSTRUCTIONS}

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
- REQUIRED SUBCATEGORIES (use "par" field to reference parent category name):
  * Under "Housing": "Rent/Mortgage", "Utilities", "Insurance" 
  * Under "Transportation": "Gas", "Car Payment", "Maintenance", "Public Transit"
  * Under "Food": "Groceries", "Dining Out", "Coffee"
  * Under "Entertainment": "Streaming Services", "Movies", "Hobbies"
  * Under "Shopping": "Clothing", "Electronics", "General"
  * Under "Healthcare": "Insurance", "Medications", "Doctor Visits"

CRITICAL RULES FOR FUTURE BUDGET:
- This is a FORWARD-LOOKING budget - ignore past one-time purchases
- ONLY create items with recurring schedules (rep=true) 
- Combine all grocery purchases into ONE weekly "Groceries" budget item
- Combine all gas/fuel purchases into ONE weekly/biweekly "Gas" budget item  
- Combine all restaurant/dining into ONE weekly "Dining Out" budget item
- Average amounts across multiple occurrences to find typical spending
- NO ONE-TIME ITEMS - the budget is for planning future expenses
- NEVER USE BRAND NAMES in the "des" (description) field - use generic descriptions only
  * Use: "Mobile phone service", "Credit card payment", "Internet service"
  * Not: Company or brand names
- The "bnk" field is for brand/bank statement names, "des" is for generic descriptions

Return ONLY the JSON object that validates against the backupDataSchema. No markdown, no explanations.`;
  }

  validateAIResponse(response: string): { data: ValidatedBackupData | null; errors?: string[] } {
    try {
      // Remove any markdown code blocks if present
      const cleanedResponse = response
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/gi, '')
        .trim();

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