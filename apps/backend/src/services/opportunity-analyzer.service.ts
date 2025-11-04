/**
 * Opportunity Analyzer Service
 *
 * Uses existing AI infrastructure (TrackedAIProvider) to analyze user budget data
 * and identify applicable affiliate opportunities.
 *
 * Single Responsibility: AI-powered opportunity detection using tracked AI provider
 *
 * IMPORTANT: This service uses the centralized AI infrastructure to ensure:
 * - Consistent usage tracking
 * - Monthly token limits enforcement
 * - Cost monitoring
 * - No code duplication
 */

import type { AIMessage } from '../lib/ai-providers';
import type { AffiliateWithDetails } from '../repositories/affiliates.repository';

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

export interface OpportunityResult {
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
  opportunities: OpportunityResult[];
  summary?: {
    totalOpportunitiesFound: number;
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

export class OpportunityAnalyzerService {
  /**
   * Build system prompt with affiliate catalog and instructions
   * This is the "cached" part - same for all users
   */
  private static buildSystemPrompt(affiliates: AffiliateWithDetails[]): string {
    const currentMonth = new Date().getMonth(); // 0-11

    return `You are a financial analysis AI helping users find savings opportunities through affiliate partnerships.

# DATA SCHEMA

All monetary amounts are in CENTS (e.g., 45678 = $456.78).

## items[] - User's Budget Items
- id: Unique identifier
- nm: Item name/description (e.g., "Auto Loan - BOA", "Netflix Subscription")
- amt: Amount in cents (can be positive for income, negative for expenses)
- sts: Status - "S" (Scheduled), "P" (Paid), "R" (Resolved)
- category:
  - nm: Category name (e.g., "Car Payment", "Streaming Services")
  - typ: "I" (Income), "E" (Expense), "T" (Transfer)
- schedule:
  - rep: true if recurring monthly, false if one-time
  - amt: Scheduled recurring amount in cents
- bnk: Bank transaction description used for matching (e.g., "NETFLIX", "CHASE AUTO LOAN")

## totals[] - Current Account Balances
- nm: Account name (e.g., "CHASE", "BOA", "Savings")
- bal: Current account balance in cents

# AVAILABLE AFFILIATE OPPORTUNITIES (${affiliates.length} programs)

You can recommend ANY of these affiliate programs if the user qualifies:

${this.formatAffiliatesForPrompt(affiliates)}

# DETECTION INSTRUCTIONS

For each opportunity:
1. Evaluate the trigger conditions using the user's budget data
2. Check if all rules in triggerConfig.rules are satisfied
3. Use the aiPrompt field as guidance for detection logic
4. Calculate confidence score (0.0-1.0) based on match quality
5. Generate personalized message using messageTemplate and actual data values

# CURRENT CONTEXT

- Today's date: ${new Date().toISOString().split('T')[0]}
- Current month: ${currentMonth} (0=Jan, 11=Dec)

# RESPONSE FORMAT

You must respond with ONLY valid JSON (no markdown, no explanation):

{
  "opportunities": [
    {
      "id": "hysa-cit-bank",
      "triggered": true,
      "confidence": 0.98,
      "commission": 7500,
      "purposeCategory": "banking",
      "savings": 37500,
      "savingsCalc": "Based on $10,000 deposit earning 4% vs 0.05% = $395/year savings",
      "timeframe": "annual",
      "reason": "User has $15,491.85 in checking accounts, qualifies for CIT Bank high-yield savings",
      "message": "You have $15,491.85 in checking accounts. CIT Bank offers up to 5% APY.",
      "dataPoints": {
        "checkingBalance": 1549185,
        "accountsAnalyzed": ["BOA", "CHASE"],
        "threshold": 100000,
        "affiliateLink": "https://example.com/affiliate-link",
        "name": "CIT Bank High-Yield Savings",
        "category": "banking"
      }
    }
  ]
}

IMPORTANT:
- Return ALL opportunities that match (don't limit to top 3)
- Include purposeCategory field matching the category (e.g., "banking", "loans", "investing")
- Calculate realistic savings estimates with detailed savingsCalc explanations
- Include confidence score (0.0-1.0) for each opportunity
- Provide specific dataPoints that triggered each opportunity (including affiliateLink, name, and category)
- Sort by savings amount (highest first)

Note: The backend will calculate summary statistics and limit to 2 per category.`;
  }

  /**
   * Build user-specific analysis prompt
   * This changes for each request
   */
  private static buildUserPrompt(itemEvents: ItemEvent[]): string {
    // Reduce payload - only send essential fields
    const reducedPayload = {
      items: itemEvents.map(e => ({
        id: e.id,
        nm: e.nm,
        amt: e.amt,
        sts: e.sts,
        category: e.category ? {
          nm: e.category.nm,
          typ: e.category.typ
        } : undefined,
        schedule: e.schedule ? {
          rep: e.schedule.rep,
          amt: e.schedule.amt
        } : undefined,
        bnk: e.bnk
      })),
      totals: itemEvents[0]?.totals || []
    };

    return `# USER'S BUDGET DATA

${JSON.stringify(reducedPayload, null, 2)}

# YOUR TASK

Analyze this budget data and identify ALL applicable affiliate opportunities.

Instructions:
1. Check EVERY opportunity's trigger conditions
2. Return ALL that match (not just top 3)
3. Rank by commission amount (highest first)
4. Include confidence score (0.0-1.0) for each
5. Provide specific data points that triggered each opportunity
6. Generate personalized messages using actual values from user's data
7. Include affiliateLink, name, and category in dataPoints for each opportunity

Special Rules:
- For HIGH-YIELD SAVINGS: Calculate total checking balance (exclude accounts named "Savings")
- For AUTO LOANS: Look for category, name, or bank description containing car/auto/vehicle keywords
- For INVESTING: Calculate monthly surplus = Sum(income) - Sum(expenses), ignore transfers
- For SUBSCRIPTIONS: Count recurring items with streaming/subscription keywords
- For DEBT: Only recommend if genuinely helpful (debt > $500/month), include warning
- For BUSINESS: Only show if business/freelance income detected
- For SEASONAL (TurboTax): Only show during tax season (Jan-Apr)

Respond with JSON only.`;
  }

  /**
   * Format affiliates for AI prompt (system context)
   */
  private static formatAffiliatesForPrompt(affiliates: AffiliateWithDetails[]): string {
    return affiliates.map((affiliate, index) => {
      const commission = (affiliate.commission_amount / 100).toFixed(2);
      const recurring = affiliate.commission_type === 'recurring'
        ? ` (${affiliate.recurring_months ? affiliate.recurring_months + ' months' : 'lifetime'} recurring)`
        : '';

      return `## ${index + 1}. ${affiliate.name}

- **ID:** "${affiliate.affiliate_id}"
- **Partner:** ${affiliate.partner}
- **Category:** ${affiliate.category}
- **Commission:** $${commission}${recurring}
- **Tier:** ${affiliate.tier} (${affiliate.min_mau} MAU required)
- **Affiliate Link:** ${affiliate.affiliate_link}

**Trigger Configuration:**
- Type: ${affiliate.trigger_config.type}
- Rules: ${JSON.stringify(affiliate.trigger_config.rules, null, 2)}

**Detection Guidance:**
${affiliate.trigger_config.aiPrompt}

**Message Template:**
"${affiliate.message_template}"

**UI Priority:** ${affiliate.ui_priority} (lower = higher priority)`.trim();
    }).join('\n\n');
  }

  /**
   * Build messages array for AI provider (DEPRECATED - use buildMessagesForCache)
   * Separates system context from user-specific data
   *
   * @deprecated Use buildMessagesForCache instead for context caching support
   */
  static buildMessages(
    itemEvents: ItemEvent[],
    affiliates: AffiliateWithDetails[]
  ): AIMessage[] {
    return [
      {
        role: 'system',
        content: this.buildSystemPrompt(affiliates)
      },
      {
        role: 'user',
        content: this.buildUserPrompt(itemEvents)
      }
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
    itemEvents: ItemEvent[],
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
    }
  ): {
    messages: AIMessage[];
    cacheConfig: {
      systemPrompt: string;
      ttlSeconds: number;
      cacheKey: string;
    };
  } {
    // Build user prompt with optional analytics
    let userPrompt = this.buildUserPrompt(itemEvents);

    // Append account analytics if provided
    if (accountAnalytics && accountAnalytics.accounts.length > 0) {
      userPrompt += '\n\n# FINANCIAL HEALTH METRICS (Last 90 Days)\n\n';
      userPrompt += 'Use these metrics to make better recommendations:\n\n';

      userPrompt += '## Account Analytics:\n';
      accountAnalytics.accounts.forEach(acc => {
        userPrompt += `\n### ${acc.accountName}:\n`;
        userPrompt += `- Current Balance: $${(acc.currentBalance / 100).toFixed(2)}\n`;
        userPrompt += `- Lowest Balance (90d): $${(acc.lowestBalance / 100).toFixed(2)}\n`;
        userPrompt += `- Highest Balance (90d): $${(acc.highestBalance / 100).toFixed(2)}\n`;
        userPrompt += `- Average Balance (90d): $${(acc.avgBalance / 100).toFixed(2)}\n`;
        userPrompt += `- Volatility Score: ${acc.volatilityScore}/100 (${
          acc.volatilityScore > 50 ? 'HIGH - frequent balance swings' :
          acc.volatilityScore > 25 ? 'MODERATE - some fluctuation' :
          'LOW - stable balance'
        })\n`;
        userPrompt += `- Days Analyzed: ${acc.daysAnalyzed}\n`;
      });

      userPrompt += `\n## Overall Financial Health:\n`;
      userPrompt += `- Lowest Total Balance (90d): $${(accountAnalytics.overallLowestBalance / 100).toFixed(2)}\n`;
      userPrompt += `- Highest Total Balance (90d): $${(accountAnalytics.overallHighestBalance / 100).toFixed(2)}\n`;
      userPrompt += `- Average Total Balance (90d): $${(accountAnalytics.overallAvgBalance / 100).toFixed(2)}\n`;
      userPrompt += `- Trend: ${accountAnalytics.trendDirection.toUpperCase()}\n`;

      userPrompt += `\n## Recommendation Guidelines:\n`;
      userPrompt += `- If volatilityScore > 50: Prioritize emergency fund and stability products\n`;
      userPrompt += `- If lowestBalance < $100: User is paycheck-to-paycheck, recommend budgeting tools\n`;
      userPrompt += `- If trendDirection = "declining": Prioritize debt management and expense reduction\n`;
      userPrompt += `- If trendDirection = "improving": Safe to recommend investment and savings products\n`;
      userPrompt += `- If avgBalance >> currentBalance: User may be in temporary low period\n`;
      userPrompt += `- If currentBalance >> avgBalance: User may have temporary windfall\n`;
    }

    return {
      messages: [
        {
          role: 'user',
          content: userPrompt
        }
      ],
      cacheConfig: {
        systemPrompt: this.buildSystemPrompt(affiliates),
        ttlSeconds: 21600, // 6 hours
        cacheKey: `affiliate-catalog-v1-${affiliates.length}`
      }
    };
  }

  /**
   * Parse AI response and validate structure
   */
  static parseResponse(aiResponse: string): AnalysisResponse {
    try {
      const parsed = JSON.parse(aiResponse);

      // Basic validation - only opportunities array is required
      // Summary is calculated deterministically on the backend
      if (!parsed.opportunities || !Array.isArray(parsed.opportunities)) {
        throw new Error('Invalid response: missing opportunities array');
      }

      return {
        opportunities: parsed.opportunities,
        summary: parsed.summary // Optional
      };
    } catch (error) {
      console.error('[Opportunity Analyzer] Failed to parse AI response:', error);
      console.error('[Opportunity Analyzer] Raw response:', aiResponse);
      throw new Error(`Failed to parse AI response: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}
