import { z } from 'zod';
import { aiProvider } from './ai-providers';
import { calculateGeminiCostRaw } from '@my-eb-app/shared';

// Types and interfaces
export interface Transaction {
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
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

// AI System Prompt for transaction matching
const TRANSACTION_MATCHER_PROMPT = `You are a transaction matcher. Match bank transactions to scheduled expenses.

IMPORTANT: The 'Bank name' field contains the STABLE part of bank descriptions.
For example, if a transaction says "DIRECT DEP ABC COMPANY 091825", the bank name might be "DIRECT DEP ABC COMPANY".
Match if the bank name is CONTAINED IN the transaction description.

Look for obvious matches:
1. If scheduled expense has a "Bank name" that appears in the transaction description
2. Amounts match exactly or within $5
3. Dates match within 3 days
4. Names are similar (e.g., "PG&E UTILITY PAYMENT" matches "PG&E Bill")

Common matches to find:
- Payroll/Direct deposits → Paychecks
- Utility companies → Utility bills
- Streaming services → Subscriptions
- Restaurant names → Dining out
- Grocery stores → Groceries

Always return valid JSON with the exact structure shown in the user prompt.

IMPORTANT Discrepancy Detection (ALWAYS report these):
- Amount differences:
  - Low severity: 1-5% variance
  - Medium severity: 5-15% variance  
  - High severity: >15% variance
- Date differences:
  - Low severity: 1-3 days off
  - Medium severity: 4-7 days off
  - High severity: >7 days off
- Frequency mismatches:
  - Always HIGH severity (e.g., expected monthly but occurring bi-weekly)

For EVERY match with discrepancies:
1. Include detailed discrepancy information
2. Calculate variance (e.g., "+12%" or "-5 days")
3. Assign severity level
4. Provide actionable suggestion like:
   - "Update amount from $50 to $56 (+12%)"
   - "Shift schedule date from 15th to 12th (-3 days)"
   - "Change frequency from monthly to bi-weekly"

Even for HIGH confidence matches, ALWAYS report discrepancies so users can update their budgets for better accuracy.

EXAMPLE RESPONSE FORMAT:
{
  "matches": [
    {
      "itemId": "abc123",
      "eventPos": 5,
      "transactionIndex": 2,
      "confidence": 95,
      "matchReason": "bank_name",
      "discrepancies": [
        {
          "type": "amount",
          "expected": 50,
          "actual": 52.50,
          "variance": "+5%",
          "severity": "low",
          "suggestion": "Update amount from $50 to $52.50"
        }
      ]
    }
  ],
  "scheduleAlignments": [...],
  "discrepancyNotifications": [...],
  "summary": {
    "totalTransactions": 10,
    "matchedCount": 8,
    "unmatchedCount": 2,
    "alignmentSuggestions": 3,
    "discrepanciesFound": 5,
    "highSeverityCount": 1
  }
}

Return ONLY valid JSON, no additional text or markdown formatting.`;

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
   * Match transactions to budget items using AI
   * Now accepts ItemEvent array directly for cleaner data flow
   */
  async matchTransactionsWithAI(
    transactions: Transaction[],
    itemEvents: ItemEvent[],
  ): Promise<AIMatchResponse> {
    // For backward compatibility, also accept legacy format
    return this.matchTransactionsWithItemEvents(transactions, itemEvents);
  }

  /**
   * New method that works directly with ItemEvent array
   */
  async matchTransactionsWithItemEvents(
    transactions: Transaction[],
    itemEvents: ItemEvent[],
  ): Promise<AIMatchResponse> {
    console.log('matchTransactionsWithItemEvents called with:', {
      transactionCount: transactions.length,
      itemEventCount: itemEvents.length,
    });

    // Convert ItemEvent to the format expected by AI (minimal transformation)
    const enrichedPlannerEvents = itemEvents.map((event) => ({
      pos: event.pos,
      itemId: event.item?.id || event.id,
      itemName: event.displayName || event.nm,
      bnk: event.item?.bnk, // Bank statement name if available
      amount: event.amt / 100, // Convert from cents to dollars
      date: event.payOn?.toDate?.() ? event.payOn.toDate().toISOString() : new Date().toISOString(),
      frequency: event.schedule?.rep ? (event.schedule.weekly ? 'weekly' : 'monthly') : 'once',
      isResolved: event.sts === 'R' || event.sts === 'P',
    }));

    const prompt = `
Match bank transactions to scheduled expenses.

BANK TRANSACTIONS:
${transactions.map((t, i) =>
  `${i}. ${t.date} | "${t.description}" | $${Math.abs(t.amount).toFixed(2)}`
).join('\n')}

SCHEDULED EXPENSES:
${enrichedPlannerEvents.slice(0, 50).map(e => {
  const parts = [`ID: ${e.itemId}`, `Pos: ${e.pos}`, `${e.date.split('T')[0]}`, `"${e.itemName}"`, `$${Math.abs(e.amount).toFixed(2)}`];
  if (e.bnk) parts.push(`[Bank text: "${e.bnk}"]`);
  return parts.join(' | ');
}).join('\n')}

MATCHING RULES:
1. If expense has [Bank text], check if it appears IN the transaction description
   Example: Bank text "DIRECT DEP" matches transaction "DIRECT DEP ABC COMPANY 091825"
2. Amount within $5 AND date within 3 days
3. Similar names (e.g., transaction "PG&E UTILITY" matches expense "PG&E Bill")

Find these obvious matches:
- Transaction "DEPOSIT - PAYROLL" $3245 on 09/18 → should match "Bi-weekly Paycheck" $3245 on 09/18
- Transaction "WATER COMPANY UTILITY" $78.45 on 09/19 → should match "Water Bill" $78.45 on 09/19
- Transaction "ORTHODONTIST PAYMENT" $225 on 09/25 → should match "Orthodontist Payment" $225 on 09/25

{
  "matches": [
    {
      "itemId": "actual_id_from_scheduled_expense",
      "eventPos": 1,
      "transactionIndex": 3,
      "confidence": 95,
      "matchReason": "amount_date"
    }
  ],
  "summary": {
    "totalTransactions": ${transactions.length},
    "matchedCount": 0,
    "unmatchedCount": ${transactions.length}
  }
}`;

    console.log('Sending prompt to AI provider. Prompt length:', prompt.length);

    let aiResponse;
    try {
      // Call AI with system prompt and user data (using Gemini by default for cost efficiency)
      console.log('[Transaction Matching] Calling AI provider...');
      aiResponse = await aiProvider.getCompletion(
        [
          { role: 'system', content: TRANSACTION_MATCHER_PROMPT },
          { role: 'user', content: prompt },
        ],
        'high', // Use Pro model for best matching accuracy
      );
      console.log('AI provider responded successfully');
    } catch (error) {
      console.error('AI provider error:', error);
      console.error('Error details:', {
        message: error instanceof Error ? error.message : 'Unknown error',
        stack: error instanceof Error ? error.stack : undefined,
      });
      throw new Error(`AI provider failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Log token usage and cost
    console.log('[Transaction Matching] Tokens used:', {
      prompt: aiResponse.tokens.prompt,
      completion: aiResponse.tokens.completion,
      total: aiResponse.tokens.total
    });

    // Calculate cost using shared calculator
    const totalCost = calculateGeminiCostRaw(aiResponse.tokens, aiResponse.model);

    console.log(`[Transaction Matching] Model: ${aiResponse.model}`);
    console.log(`[Transaction Matching] Cost: $${totalCost.toFixed(6)}`);

    // Parse and validate response with Zod
    let parsedJson: any;
    try {
      console.log('[Transaction Matching] Raw AI response:', aiResponse.content.substring(0, 500));

      // Clean the response (remove any markdown formatting if present)
      const cleanedResponse = aiResponse.content
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();

      console.log('[Transaction Matching] Cleaned response:', cleanedResponse.substring(0, 500));

      parsedJson = JSON.parse(cleanedResponse);
      console.log('[Transaction Matching] Parsed JSON:', JSON.stringify(parsedJson, null, 2).substring(0, 500));

      const parsed = AIMatchResponseSchema.parse(parsedJson);

      // Add cost and token info to the response
      return {
        ...parsed,
        tokensUsed: aiResponse.tokens.total,
        model: aiResponse.model,
        cost: totalCost
      };
    } catch (error) {
      console.error('AI response validation failed:', error);
      console.error('Error details:', {
        name: error instanceof Error ? error.name : 'Unknown',
        message: error instanceof Error ? error.message : 'Unknown error',
      });

      // Try to return partial data if we have matches
      if (parsedJson && parsedJson.matches) {
        console.log(`[Transaction Matching] Returning ${parsedJson.matches.length} matches despite validation error`);
        return {
          matches: parsedJson.matches || [],
          summary: parsedJson.summary || {
            totalTransactions: transactions.length,
            matchedCount: parsedJson.matches?.length || 0,
            unmatchedCount: transactions.length - (parsedJson.matches?.length || 0),
          },
          scheduleAlignments: parsedJson.scheduleAlignments || [],
          discrepancyNotifications: parsedJson.discrepancyNotifications || [],
          tokensUsed: aiResponse.tokens.total,
          model: aiResponse.model,
          cost: totalCost
        };
      }

      // Return a minimal valid response if AI fails completely
      console.error('[Transaction Matching] Returning empty response due to parsing failure');
      return {
        matches: [],
        scheduleAlignments: [],
        discrepancyNotifications: [],
        summary: {
          totalTransactions: transactions.length,
          matchedCount: 0,
          unmatchedCount: transactions.length,
          alignmentSuggestions: 0,
          discrepanciesFound: 0,
          highSeverityCount: 0,
        },
        tokensUsed: aiResponse.tokens.total,
        model: aiResponse.model,
        cost: totalCost
      };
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
