/**
 * Offer Analyzer Service
 *
 * Uses existing AI infrastructure (TrackedAIProvider) to analyze user budget data
 * and identify applicable affiliate offers.
 *
 * Single Responsibility: AI-powered offer detection using tracked AI provider
 *
 * IMPORTANT: This service uses the centralized AI infrastructure to ensure:
 * - Consistent usage tracking
 * - Monthly token limits enforcement
 * - Cost monitoring
 * - No code duplication
 */

import type { AIMessage } from '../lib/ai-providers';
import type { AffiliateWithDetails } from '../repositories/affiliates.repository';

// Lightweight item summary for AI (no events - just the item details)
export interface ItemSummary {
  nm: string; // Item name
  amt: number; // Amount in cents
  rec: boolean; // Is recurring
  cat?: string; // Category name
  typ?: 'I' | 'E' | 'T'; // Category type
  bnk?: string; // Bank match string
}

// Account balance summary
export interface AccountSummary {
  nm: string; // Account name
  cur: number; // Current balance in cents
}

// Budget summary for AI analysis
export interface BudgetSummary {
  items: ItemSummary[];
  accounts: AccountSummary[];
  totBal: number; // Total current balance
  highBal: number; // Highest balance projection (12mo)
  lowBal: number; // Lowest balance projection (12mo)
}

// Legacy interface - kept for backward compatibility
export interface ItemEvent {
  id: string;
  nm: string;
  amt: number;
  sts: 'S' | 'P' | 'R';
  account?: {
    nm: string;
    bal: number;
  };
  totals?: Array<{
    nm: string;
    bal: number;
  }>;
  category?: {
    nm: string;
    typ: 'I' | 'E' | 'T';
  };
  schedule?: {
    amt: number;
    rep: boolean;
  };
  bnk?: string;
}

export interface OfferResult {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  purposeCategory?: string;
  savings: number;
  savingsCalc?: string;
  timeframe?: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, unknown>;
}

export interface AnalysisResponse {
  offers: OfferResult[];
  summary?: {
    totalOffersFound: number;
    totalPotentialCommission: number;
    categoriesTriggered: string[];
    checkingBalance: number;
    savingsBalance: number;
    monthlyIncome: number;
    monthlyExpenses: number;
    monthlySurplus: number;
    subscriptionCount: number;
    businessIncomeDetected: boolean;
    debtPaymentsDetected: boolean;
  };
}

export class OfferAnalyzerService {
  /**
   * Build budget summary from items and accounts
   * Calculates balance projections for next 12 months
   */
  static buildBudgetSummary(
    items: Array<{ nm: string; sch: Array<{ amt: number; rep?: boolean }>; cat?: string; bnk?: string | null }>,
    accounts: Array<{ nm: string; bal: number }>,
    categories: Array<{ id: string; nm: string; typ: 'I' | 'E' | 'T' }>,
  ): BudgetSummary {
    // Convert items to summaries
    const itemSummaries: ItemSummary[] = items.flatMap((item) => {
      const category = categories.find((c) => c.id === item.cat);

      // Create one summary per schedule (items can have multiple schedules)
      return item.sch.map((schedule) => ({
        nm: item.nm,
        amt: schedule.amt,
        rec: schedule.rep ?? false,
        cat: category?.nm,
        typ: category?.typ,
        bnk: item.bnk ?? undefined,
      }));
    });

    // Convert accounts to summaries
    const accountSummaries: AccountSummary[] = accounts.map((acc) => ({
      nm: acc.nm,
      cur: acc.bal,
    }));

    // Calculate total current balance
    const totBal = accounts.reduce((sum, acc) => sum + acc.bal, 0);

    // Calculate balance projections (next 12 months)
    // Sum all recurring income and expenses from schedules
    let monthlyIncome = 0;
    let monthlyExpenses = 0;

    items.forEach((item) => {
      item.sch.forEach((schedule) => {
        if (schedule.rep) {
          if (schedule.amt > 0) {
            monthlyIncome += schedule.amt;
          } else {
            monthlyExpenses += Math.abs(schedule.amt);
          }
        }
      });
    });

    const monthlySurplus = monthlyIncome - monthlyExpenses;

    // Project highest and lowest balances
    const highBal = totBal + Math.max(0, monthlySurplus * 12);
    const lowBal = totBal + Math.min(0, monthlySurplus * 12);

    return {
      items: itemSummaries,
      accounts: accountSummaries,
      totBal,
      highBal,
      lowBal,
    };
  }

  /**
   * Build system prompt with affiliate catalog and instructions
   * This is the "cached" part - same for all users
   */
  private static buildSystemPrompt(affiliates: AffiliateWithDetails[]): string {
    const currentMonth = new Date().getMonth(); // 0-11

    return `You are a financial AI matching users to affiliate offers.

# AFFILIATE CATALOG (${affiliates.length} programs)

Format: ID|Category|Commission|TriggerPrompt|MessageTemplate

${this.formatAffiliatesForPrompt(affiliates)}

# MATCHING PROCESS

1. Check user's items/accounts against each offer's trigger prompt
2. Calculate confidence (0.0-1.0) and savings estimate
3. Return ALL matches

# CONTEXT

Today: ${new Date().toISOString().split('T')[0]}
Month: ${currentMonth} (0=Jan, 11=Dec)

# OUTPUT (JSON only, no markdown)

{
  "offers": [{
    "id": "offer-id",
    "triggered": true,
    "confidence": 0.95,
    "commission": 7500,
    "purposeCategory": "banking",
    "savings": 37500,
    "savingsCalc": "explanation",
    "timeframe": "annual",
    "reason": "why matched",
    "message": "personalized message",
    "dataPoints": {
      "affiliateLink": "url",
      "name": "Offer Name",
      "category": "banking"
    }
  }]
}`;
  }

  /**
   * Build user-specific analysis prompt
   * This changes for each request
   */
  private static buildUserPrompt(budgetSummary: BudgetSummary): string {
    return `# USER BUDGET DATA

${JSON.stringify(budgetSummary, null, 2)}

# TASK

Identify ALL applicable offers by checking trigger conditions against user data.

## Field Definitions
- items[].nm: Item name
- items[].amt: Amount in cents (negative = expense, positive = income)
- items[].rec: Is recurring (true/false)
- items[].cat: Category name
- items[].typ: Category type (I=Income, E=Expense, T=Transfer)
- items[].bnk: Bank transaction match string
- accounts[].nm: Account name
- accounts[].cur: Current balance in cents
- totBal: Total current balance across all accounts
- highBal: Highest projected balance (next 12mo)
- lowBal: Lowest projected balance (next 12mo)

## Matching Rules
- HIGH-YIELD SAVINGS: totBal > threshold, exclude "Savings" accounts
- AUTO LOANS: bnk/nm/cat contains car/auto/vehicle
- INVESTING: Monthly surplus = Sum(income) - Sum(expenses), ignore transfers
- SUBSCRIPTIONS: Count rec=true items with streaming/subscription keywords
- DEBT: Only if debt payments > $500/month
- BUSINESS: Only if business/freelance income detected
- SEASONAL: Only during appropriate months

Return JSON with ALL matching offers.`;
  }

  /**
   * Format affiliates for AI prompt (system context)
   * Simplified to reduce token usage
   */
  private static formatAffiliatesForPrompt(
    affiliates: AffiliateWithDetails[],
  ): string {
    return affiliates
      .map((aff) => {
        const commission = (aff.commission_amount / 100).toFixed(2);
        return `${aff.affiliate_id}|${aff.category}|$${commission}|${aff.trigger_config.aiPrompt}|${aff.message_template}`;
      })
      .join('\n');
  }

  /**
   * Build messages array for AI provider (DEPRECATED - use buildMessagesForCache)
   * Separates system context from user-specific data
   *
   * @deprecated Use buildMessagesForCache instead for context caching support
   */
  static buildMessages(
    itemEvents: ItemEvent[],
    affiliates: AffiliateWithDetails[],
  ): AIMessage[] {
    // Convert legacy ItemEvent[] to BudgetSummary
    const items = itemEvents.map((e) => ({
      nm: e.nm,
      amt: e.amt,
      rec: e.schedule?.rep ?? false,
      cat: e.category?.nm,
      typ: e.category?.typ,
      bnk: e.bnk,
    }));

    const accounts = itemEvents[0]?.totals?.map((t) => ({ nm: t.nm, cur: t.bal })) ?? [];
    const totBal = accounts.reduce((sum, a) => sum + a.cur, 0);

    const budgetSummary: BudgetSummary = {
      items,
      accounts,
      totBal,
      highBal: totBal, // No projection in legacy mode
      lowBal: totBal,
    };

    return [
      {
        role: 'system',
        content: this.buildSystemPrompt(affiliates),
      },
      {
        role: 'user',
        content: this.buildUserPrompt(budgetSummary),
      },
    ];
  }

  /**
   * Build messages for context caching
   * Returns user messages and cache config separately
   *
   * The system prompt (affiliate catalog) is cached for 6 hours to reduce costs.
   * User-specific data is sent fresh each time.
   *
   * Note: Gemini requires >= 1024 tokens for caching. With 37 affiliates (~850 tokens),
   * the system will automatically fallback to non-cached mode. Caching becomes effective
   * when the affiliate catalog grows to ~50+ affiliates.
   */
  static buildMessagesForCache(
    budgetSummary: BudgetSummary,
    affiliates: AffiliateWithDetails[],
    accountAnalytics?: {
      accounts: Array<{
        accountName: string;
        currentBalance: number;
        lowestBalance: number;
        highestBalance: number;
        avgBalance: number;
        volatilityScore: number;
        daysAnalyzed: number;
      }>;
      overallLowestBalance: number;
      overallHighestBalance: number;
      overallAvgBalance: number;
      criticallyLowDays: number;
      trendDirection: 'improving' | 'declining' | 'stable';
    },
  ): {
    messages: AIMessage[];
    cacheConfig: {
      systemPrompt: string;
      ttlSeconds: number;
      cacheKey: string;
    };
  } {
    // Build user prompt
    let userPrompt = this.buildUserPrompt(budgetSummary);

    // Append simplified account analytics if provided
    if (accountAnalytics && accountAnalytics.accounts.length > 0) {
      userPrompt += '\n\n# FINANCIAL HEALTH (90d)';

      // Concise per-account metrics
      accountAnalytics.accounts.forEach((acc) => {
        userPrompt += `\n${acc.accountName}: cur=${acc.currentBalance} low=${acc.lowestBalance} high=${acc.highestBalance} avg=${acc.avgBalance} vol=${acc.volatilityScore}`;
      });

      // Overall metrics
      userPrompt += `\n\nOverall: low=${accountAnalytics.overallLowestBalance} high=${accountAnalytics.overallHighestBalance} avg=${accountAnalytics.overallAvgBalance} trend=${accountAnalytics.trendDirection}`;
    }

    return {
      messages: [
        {
          role: 'user',
          content: userPrompt,
        },
      ],
      cacheConfig: {
        systemPrompt: this.buildSystemPrompt(affiliates),
        ttlSeconds: 21600, // 6 hours
        cacheKey: `affiliate-catalog-v2-${affiliates.length}`, // v2 for new format
      },
    };
  }

  /**
   * Parse AI response and validate structure
   */
  static parseResponse(aiResponse: string): AnalysisResponse {
    try {
      const parsed = JSON.parse(aiResponse);

      // Basic validation - only offers array is required
      // Summary is calculated deterministically on the backend
      if (!parsed.offers || !Array.isArray(parsed.offers)) {
        throw new Error('Invalid response: missing offers array');
      }

      return {
        offers: parsed.offers,
        summary: parsed.summary, // Optional
      };
    } catch (error) {
      console.error('[Offer Analyzer] Failed to parse AI response:', error);
      console.error('[Offer Analyzer] Raw response:', aiResponse);
      throw new Error(
        `Failed to parse AI response: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }
  }
}
