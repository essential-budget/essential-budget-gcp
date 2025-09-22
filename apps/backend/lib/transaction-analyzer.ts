import { z } from 'zod';
import { aiProvider } from './ai-providers';

// Types and interfaces
export interface Transaction {
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
  hash?: string;
}

// Import frontend types to maintain consistency
export interface Timestamp {
  seconds: number;
  nanoseconds: number;
  toDate(): Date;
}

export interface Item {
  id: string;
  bgt: string;
  nm: string;
  des?: string;
  act: string;
  cat: string;
  auto: boolean;
  sort: number;
  bnk?: string;
  del?: number[];
  res?: number[];
  sch: Schedule[];
  category: Category;
  account: Account;
}

export interface Schedule {
  amt: number;
  rep?: boolean;
  weekly?: boolean;
  evy?: number;
  on?: Timestamp;
  dts?: Array<number>;
  beg?: Timestamp;
  hasEnd?: boolean;
  end?: Timestamp;
  dys?: Array<number>;
  onDate?: Timestamp;
  begDate?: Timestamp;
  endDate?: Timestamp;
}

export interface Category {
  id: string;
  bgt: string;
  typ: 'I' | 'E';
  nm: string;
  des?: string;
  icn?: string;
  clr?: string;
  bg?: string;
  sort?: number;
  par?: string;
  children?: Category[];
}

export interface Account {
  id: string;
  bgt: string;
  nm: string;
  des: string;
  bal: number;
  clr?: string;
  bg?: string;
  icn?: string;
  sort: number;
}

export interface ItemEventChange {
  id: string;
  budgetId: string;
  itemId: string;
  pos: number;
  nm?: string;
  des?: string;
  cat?: string;
  act?: string;
  sort?: number;
  amt?: number;
  sts?: string;
  payOn?: Timestamp;
  pdOn?: Timestamp;
}

// Use the same ItemEvent interface as frontend for consistency
export interface ItemEvent {
  header: boolean;
  id: string;
  index: number;
  pos: number;
  nm: string;
  displayName: string;
  des?: string;
  sort: number;
  amt: number;
  sts: string; // ItemEventStatus
  stsFormatted?: string;
  dueOn: Timestamp;
  payOn: Timestamp;
  adj: number;
  pdOn?: Timestamp;
  totals: { nm: string; bal: number }[];
  item: Item;
  schedule: Schedule;
  change?: ItemEventChange;
}

// Legacy interfaces for backward compatibility
export interface BudgetItem {
  id: string;
  name: string;
  bnk?: string; // bank statement name (shortened)
  amount: number;
  frequency: string;
  nextDate?: string;
}

export interface PlannerItemEvent {
  pos: number; // Position in array (0-indexed)
  itemId: string;
  itemName: string;
  bnk?: string; // bank statement name (shortened)
  amount: number;
  date: string; // ISO date
  frequency: string;
  isResolved: boolean;
}

// Zod schema for AI response validation
export const ItemResolutionSchema = z.object({
  itemId: z.string().describe('The ID of the budget item to resolve'),
  eventPos: z
    .number()
    .describe('The position in the planner events array (0-indexed)'),
  transactionIndex: z
    .number()
    .describe('Index of matched transaction in bank transactions array'),
  confidence: z.number().min(0).max(100).describe('Confidence score 0-100'),
  matchReason: z.enum([
    'exact_name',
    'bank_name',
    'amount_date',
    'fuzzy',
    'bank_name_amount',
    'category_date',
    'name_amount',
    'category_amount',
    'name_date',
    'exact_match'
  ]),
  discrepancies: z
    .array(
      z.object({
        type: z.enum(['amount', 'date', 'frequency']),
        expected: z.union([z.string(), z.number()]),
        actual: z.union([z.string(), z.number()]),
        variance: z.string().describe('e.g., "+15%" or "-3 days"'),
        severity: z.enum(['low', 'medium', 'high']),
        suggestion: z.string(),
      }),
    )
    .optional()
    .describe('Discrepancies that require user attention'),
});

export const AIMatchResponseSchema = z.object({
  matches: z.array(ItemResolutionSchema),
  scheduleAlignments: z
    .array(
      z.object({
        itemId: z.string(),
        itemName: z.string(),
        currentSchedule: z.object({
          amount: z.number(),
          frequency: z.string(),
          nextDate: z.string(),
        }),
        detectedPattern: z.object({
          amount: z.number(),
          frequency: z.string(),
          suggestedDate: z.string(),
          transactionIndices: z
            .array(z.number())
            .describe('Indices of transactions in bank array'),
        }),
        confidence: z.number().min(0).max(100),
        recommendation: z.string(),
      }),
    )
    .optional(),
  discrepancyNotifications: z
    .array(
      z.object({
        itemId: z.string(),
        itemName: z.string(),
        severity: z.enum(['low', 'medium', 'high']),
        type: z.enum(['amount', 'date', 'frequency', 'multiple']),
        message: z.string().describe('User-friendly notification message'),
        actionRequired: z.string().describe('Suggested action for the user'),
        affectedTransactions: z
          .array(z.number())
          .describe('Transaction indices'),
      }),
    )
    .optional()
    .describe(
      'Proactive notifications about discrepancies requiring attention',
    ),
  summary: z.object({
    totalTransactions: z.number(),
    matchedCount: z.number(),
    unmatchedCount: z.number(),
    alignmentSuggestions: z.number(),
    discrepanciesFound: z.number(),
    highSeverityCount: z.number(),
  }),
});

export type AIMatchResponse = z.infer<typeof AIMatchResponseSchema> & {
  tokensUsed?: number;
  model?: string;
  cost?: number;
};
export type ItemResolution = z.infer<typeof ItemResolutionSchema>;

export class TransactionAnalyzer {
  /**
   * Extract transactions from PDF/image using OCR
   */
  async extractTransactions(
    _file: Buffer,
    _mimeType: string,
  ): Promise<Transaction[]> {
    // This would integrate with the existing OCR service
    // For now, return empty array as placeholder
    throw new Error(
      'PDF/Image extraction not yet implemented - requires OCR integration',
    );
  }

  /**
   * Parse pasted text transactions
   */
  async parseTextTransactions(text: string): Promise<Transaction[]> {
    // Simple CSV/text parsing
    const lines = text.split('\n').filter((line) => line.trim());
    const transactions: Transaction[] = [];

    for (const line of lines) {
      // Try to parse common formats (CSV, tab-delimited, etc.)
      const parts = line.split(/[,\t]/).map((p) => p.trim());

      if (parts.length >= 3) {
        // Assuming format: date, description, amount
        const [dateStr, description, amountStr] = parts;
        const amount = parseFloat(amountStr.replace(/[$,]/g, ''));

        if (!isNaN(amount)) {
          transactions.push({
            date: dateStr,
            description,
            amount: Math.abs(amount),
            type: amount < 0 ? 'debit' : 'credit',
          });
        }
      }
    }

    return transactions;
  }

  /**
   * Match transactions using a prompt provided by the frontend
   * This allows the frontend to control the prompt format and instructions
   */
  async matchTransactionsWithPrompt(
    transactions: Transaction[],
    itemEvents: ItemEvent[],
    prompt: string,
  ): Promise<AIMatchResponse> {
    console.log('matchTransactionsWithPrompt called with:', {
      transactionCount: transactions.length,
      itemEventCount: itemEvents.length,
      promptLength: prompt.length,
    });

    let aiResponse;
    let totalCost = 0;

    try {
      // Call AI with the prompt from frontend (no system prompt, frontend controls everything)
      console.log('[Transaction Matching] Calling AI provider with frontend prompt...');
      aiResponse = await aiProvider.getCompletion(
        [
          { role: 'user', content: prompt },
        ],
        'high', // Use Pro model for best matching accuracy
      );
      console.log('AI provider responded successfully');

      // Calculate cost based on token usage
      if (aiResponse.tokens) {
        // Using Gemini 2.5 Pro pricing (as of Sep 2025)
        const inputCost = (aiResponse.tokens.prompt / 1000000) * 1.25; // $1.25 per 1M input tokens
        const outputCost = (aiResponse.tokens.completion / 1000000) * 10; // $10 per 1M output tokens
        totalCost = inputCost + outputCost;
        console.log(`[Transaction Matching] Token usage: ${aiResponse.tokens.prompt} input, ${aiResponse.tokens.completion} output, cost: $${totalCost.toFixed(6)}`);
      }
    } catch (error) {
      console.error('AI provider error:', error);
      throw new Error(`AI processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Parse and validate AI response
    let parsedJson: unknown;
    try {
      // The AI response should be in the format specified by the frontend prompt
      const cleanedResponse = aiResponse.content.replace(/```json\n?/g, '').replace(/```\n?/g, '');
      console.log('[Transaction Matching] Cleaned response:', cleanedResponse.substring(0, 500));
      parsedJson = JSON.parse(cleanedResponse);
      console.log('[Transaction Matching] Parsed JSON:', JSON.stringify(parsedJson, null, 2).substring(0, 500));

      // Return the parsed response directly - let frontend handle validation
      const responseData = parsedJson as Record<string, unknown>;
      return {
        ...responseData,
        tokensUsed: aiResponse.tokens.total,
        model: aiResponse.model,
        cost: totalCost
      } as AIMatchResponse;
    } catch (error) {
      console.error('AI response validation failed:', error);
      console.error('Error details:', {
        name: error instanceof Error ? error.name : 'Unknown',
        message: error instanceof Error ? error.message : 'Unknown error',
      });

      // Log the raw response for debugging
      if (aiResponse?.content) {
        console.error('[Transaction Matching] Raw AI response that failed parsing:', aiResponse.content.substring(0, 1000));
      }

      throw new Error('Failed to parse AI response. The AI returned an invalid format.');
    }
  }


  /**
   * Redact sensitive information from text
   */
  redactSensitiveData(text: string): string {
    // Redact account numbers (4+ consecutive digits)
    let redacted = text.replace(/\b\d{4,}\b/g, '****');

    // Redact potential SSNs (XXX-XX-XXXX pattern)
    redacted = redacted.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '***-**-****');

    // Redact credit card numbers (XXXX XXXX XXXX XXXX pattern)
    redacted = redacted.replace(
      /\b\d{4}\s\d{4}\s\d{4}\s\d{4}\b/g,
      '**** **** **** ****',
    );

    return redacted;
  }

  /**
   * Analyze patterns in transactions for a budget item
   */
  analyzeTransactionPatterns(
    itemName: string,
    transactions: Transaction[],
  ): {
    averageAmount: number;
    frequency: string;
    nextExpectedDate: string;
    confidence: number;
  } {
    if (transactions.length < 2) {
      return {
        averageAmount: transactions[0]?.amount || 0,
        frequency: 'unknown',
        nextExpectedDate: new Date().toISOString(),
        confidence: 0,
      };
    }

    // Calculate average amount
    const amounts = transactions.map((t) => t.amount);
    const averageAmount = amounts.reduce((a, b) => a + b, 0) / amounts.length;

    // Analyze date patterns
    const dates = transactions
      .map((t) => new Date(t.date))
      .sort((a, b) => a.getTime() - b.getTime());

    const daysBetween: number[] = [];
    for (let i = 1; i < dates.length; i++) {
      const diff =
        (dates[i].getTime() - dates[i - 1].getTime()) / (1000 * 60 * 60 * 24);
      daysBetween.push(diff);
    }

    const avgDays = daysBetween.reduce((a, b) => a + b, 0) / daysBetween.length;

    // Determine frequency
    let frequency = 'unknown';
    let confidence = 0;

    if (avgDays >= 6 && avgDays <= 8) {
      frequency = 'weekly';
      confidence = 90;
    } else if (avgDays >= 13 && avgDays <= 15) {
      frequency = 'bi-weekly';
      confidence = 90;
    } else if (avgDays >= 28 && avgDays <= 32) {
      frequency = 'monthly';
      confidence = 95;
    } else if (avgDays >= 88 && avgDays <= 92) {
      frequency = 'quarterly';
      confidence = 85;
    } else if (avgDays >= 360 && avgDays <= 370) {
      frequency = 'yearly';
      confidence = 80;
    }

    // Calculate next expected date
    const lastDate = dates[dates.length - 1];
    const nextDate = new Date(lastDate);
    nextDate.setDate(nextDate.getDate() + Math.round(avgDays));

    return {
      averageAmount,
      frequency,
      nextExpectedDate: nextDate.toISOString(),
      confidence,
    };
  }

  /**
   * Calculate confidence score for a match
   */
  calculateMatchConfidence(
    budgetItem: BudgetItem,
    transaction: Transaction,
    matchReason: string,
  ): number {
    let confidence = 0;

    // Base confidence by match type
    switch (matchReason) {
      case 'exact_name':
        confidence = 95;
        break;
      case 'bank_name':
        confidence = 90;
        break;
      case 'amount_date':
        confidence = 70;
        break;
      case 'fuzzy':
        confidence = 60;
        break;
      default:
        confidence = 50;
    }

    // Adjust for amount match
    const amountDiff =
      Math.abs(budgetItem.amount - transaction.amount) / budgetItem.amount;
    if (amountDiff <= 0.02) {
      confidence += 5; // Within 2%
    } else if (amountDiff <= 0.05) {
      confidence += 2; // Within 5%
    } else if (amountDiff > 0.15) {
      confidence -= 10; // More than 15% off
    }

    return Math.min(100, Math.max(0, confidence));
  }
}

// Export singleton instance
export const transactionAnalyzer = new TransactionAnalyzer();
