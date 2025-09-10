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

export class TransactionAnalysisService {
  private static instance: TransactionAnalysisService;

  static getInstance(): TransactionAnalysisService {
    if (!TransactionAnalysisService.instance) {
      TransactionAnalysisService.instance = new TransactionAnalysisService();
    }
    return TransactionAnalysisService.instance;
  }

  generateAnalysisPrompt(transactionText: string): string {
    return `Analyze these bank transactions and create a budget. The user has provided their transactions in the format below (could be CSV, pasted from online banking, or any other format).

IMPORTANT: You must analyze the transactions and return ONLY a valid JSON array, no other text.

Transactions provided by user:
${transactionText}

Instructions:
1. Parse the transactions regardless of format
2. Identify recurring patterns (weekly, monthly, yearly payments)
3. Group similar transactions together
4. Calculate average amounts for recurring items
5. Determine if each item is income or expense
6. Suggest appropriate categories

Return ONLY a JSON array with this exact structure (no markdown, no explanations):
[
  {
    "name": "User-friendly name (e.g., 'Netflix Subscription')",
    "bankStatementName": "Original description from bank",
    "amount": 123.45,
    "isIncome": false,
    "category": "Category (Housing/Utilities/Food/Transportation/Entertainment/etc)",
    "frequency": "monthly",
    "startDate": "2025-10-01",
    "confidence": 85
  }
]

Rules:
- Only include recurring items (appearing 2+ times) or significant one-time items
- confidence: 90-100 for clear patterns, 70-89 for likely patterns, 50-69 for possible patterns
- startDate should be the next expected occurrence
- amount should be the average if amounts vary
- Keep name short and clear (2-4 words max)
- bankStatementName should help identify the transaction in statements`;
  }

  validateAIResponse(response: string): SuggestedBudgetItem[] | null {
    try {
      // Remove any markdown code blocks if present
      const cleanedResponse = response
        .replace(/```json\n?/gi, '')
        .replace(/```\n?/gi, '')
        .trim();

      const parsed = JSON.parse(cleanedResponse);
      
      if (!Array.isArray(parsed)) {
        console.error('AI response is not an array');
        return null;
      }

      const validated: SuggestedBudgetItem[] = [];
      
      for (const item of parsed) {
        if (this.isValidBudgetItem(item)) {
          validated.push({
            name: String(item.name).substring(0, 100),
            bankStatementName: String(item.bankStatementName).substring(0, 200),
            amount: Math.abs(Number(item.amount)),
            isIncome: Boolean(item.isIncome),
            category: String(item.category).substring(0, 50),
            frequency: this.validateFrequency(item.frequency),
            startDate: this.validateDate(item.startDate),
            confidence: Math.min(100, Math.max(0, Number(item.confidence) || 50))
          });
        }
      }

      return validated.length > 0 ? validated : null;
    } catch (error) {
      console.error('Failed to parse AI response:', error);
      return null;
    }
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
}