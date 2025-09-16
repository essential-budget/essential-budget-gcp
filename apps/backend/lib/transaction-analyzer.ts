import { z } from 'zod';
import { aiProvider } from './ai-providers';

// Types and interfaces
export interface Transaction {
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
}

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
  matchReason: z.enum(['exact_name', 'bank_name', 'amount_date', 'fuzzy']),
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

export type AIMatchResponse = z.infer<typeof AIMatchResponseSchema>;
export type ItemResolution = z.infer<typeof ItemResolutionSchema>;

// AI System Prompt for transaction matching
const TRANSACTION_MATCHER_PROMPT = `You are a financial transaction matching assistant. You will receive:
1. An array of bank transactions with date, description, and amount
2. An array of planner events (expected transactions) with item details including position (pos), itemId, itemName, amount, date, frequency

Your task is to:
1. Match bank transactions to planner events using intelligent matching
2. PROACTIVELY identify and report ALL schedule discrepancies
3. Suggest budget updates for better accuracy

CRITICAL: You must respond with valid JSON matching this EXACT schema:
${JSON.stringify(AIMatchResponseSchema.shape, null, 2)}

Each match in the matches array must include:
- itemId: The ID of the matched budget item
- eventPos: The position (pos) from the planner event
- transactionIndex: Index of the matched transaction in the bank transactions array
- confidence: Score 0-100
- matchReason: One of ['exact_name', 'bank_name', 'amount_date', 'fuzzy']
- discrepancies: Array of any discrepancies found

Matching Rules (in priority order):
1. BANK NAME MATCH: If planner event's bnk field matches transaction description (95% confidence)
2. NAME + DATE MATCH: If item name appears in transaction AND date is within proximity:
   - For monthly items: Within 40% of the monthly interval (e.g., ±12 days for 30-day cycle)
   - For weekly items: Within 40% of the weekly interval (e.g., ±3 days for 7-day cycle)
   - For bi-weekly items: Within 40% of the bi-weekly interval (e.g., ±6 days for 14-day cycle)
   - Confidence: 85% if exact name match, 75% if partial match
3. AMOUNT + DATE MATCH: If amounts are within 10% AND dates are within proximity (70% confidence)
4. FUZZY NAME MATCH: Partial name matches with intelligent matching (60% confidence)

CRITICAL RULE - Do NOT Combine Different Merchant Names:
- Even if transactions occur on the same day with similar amounts, if the merchant names are different, they MUST be kept as separate budget items
- Example: "Salary/Regular Income from U.S. Dept. of XYZ" and "Department of XYZ Deposit" on the 1st of each month should be TWO separate items
- Only combine transactions if the consistent part of the merchant descriptions (used for then "bnk" field) are IDENTICAL

Date Proximity Calculation:
- Calculate the interval between recurring events based on frequency
- A transaction matches if it's within 40% of that interval from the expected date
- Example: Monthly bill due on 15th (30-day cycle) matches transactions from 3rd to 27th (±12 days)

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
   */
  async matchTransactionsWithAI(
    transactions: Transaction[],
    budgetItems: BudgetItem[],
    plannerEvents: PlannerItemEvent[],
  ): Promise<AIMatchResponse> {
    // Ensure planner events have all required fields for matching
    const enrichedPlannerEvents = plannerEvents.map((event, index) => ({
      ...event,
      pos: event.pos ?? index, // Ensure pos is set
      itemId: event.itemId,
      itemName: event.itemName,
      bnk: event.bnk, // Bank statement name if available
      amount: event.amount,
      date: event.date,
      frequency: event.frequency,
      isResolved: event.isResolved,
    }));

    const prompt = `
Bank Transactions (array index is transactionIndex):
${JSON.stringify(
  transactions.map((t, i) => ({ index: i, ...t })),
  null,
  2,
)}

Planner Events (expected transactions with positions):
${JSON.stringify(enrichedPlannerEvents, null, 2)}

Match the bank transactions to planner events using the matching rules provided.
For each match, use the exact 'pos' value from the planner event as 'eventPos'.
Include the bank transaction's index as 'transactionIndex'.
`;

    // Call AI with system prompt and user data (using Gemini by default for cost efficiency)
    const aiResponse = await aiProvider
      .getCompletion(
        [
          { role: 'system', content: TRANSACTION_MATCHER_PROMPT },
          { role: 'user', content: prompt },
        ],
        'minimal', // Low reasoning for structured output
      )
      .then((res) => res.content);

    /*
    const aiResponse = await aiProvider.generateResponse(prompt, {
    */
    // Remove the old code block
    /*
     */
    // });

    // Parse and validate response with Zod
    try {
      // Clean the response (remove any markdown formatting if present)
      const cleanedResponse = aiResponse
        .replace(/```json\n?/g, '')
        .replace(/```\n?/g, '')
        .trim();

      const parsed = AIMatchResponseSchema.parse(JSON.parse(cleanedResponse));
      return parsed;
    } catch (error) {
      console.error('AI response validation failed:', error);
      console.error('Raw AI response:', aiResponse);

      // Return a minimal valid response if AI fails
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
