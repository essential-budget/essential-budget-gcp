/**
 * Insights Routes
 *
 * API endpoints for AI-powered financial insights and analysis.
 *
 * Single Responsibility: Route handlers for financial insights feature
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository } from '../repositories';
import { createInsightsRepository, type FinancialAggregates } from '../repositories/insights.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { AffiliatesRepository, type AffiliateWithDetails } from '../repositories/affiliates.repository';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId?: string;
  correlationId?: string;
  startTime?: number;
}

const router = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
router.use('*', authMiddleware);

// Helper to ensure PostgreSQL user exists
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '', undefined);
}

// Validation schema
const FinancialSummaryRequestSchema = z.object({
  budgetId: z.string().uuid()
});


/**
 * POST /api/insights/financial-summary
 *
 * Generates AI-powered financial insights from user's budget data.
 * Returns creative bullet points analyzing trends, risks, and opportunities.
 *
 * Security:
 * - Requires authentication
 * - User can only analyze their own budget
 *
 * Request Body:
 * {
 *   "budgetId": "uuid"
 * }
 *
 * Response:
 * {
 *   "insights": string[],  // AI-generated bullet points
 *   "generatedAt": string
 * }
 */
router.post('/financial-summary', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = FinancialSummaryRequestSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid request data',
      cause: validationResult.error
    });
  }

  const { budgetId } = validationResult.data;

  try {
    // SECURITY: Verify budget access before querying data
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId, user.email);

    if (!hasAccess) {
      throw new HTTPException(403, { message: 'Access denied to this budget' });
    }

    // Calculate comprehensive financial aggregates
    const insightsRepository = createInsightsRepository(options);
    const aggregates = await insightsRepository.calculateFinancialAggregates(budgetId);

    // Debug: Log what we got
    console.log('[Insights] Aggregates:', JSON.stringify({
      categoryBreakdownLength: aggregates.categoryBreakdown.length,
      monthlyTotalsLength: aggregates.monthlyTotals.length,
      categoryBreakdown: aggregates.categoryBreakdown,
      monthlyTotals: aggregates.monthlyTotals
    }, null, 2));

    // Check if we have enough data for insights (need at least some items)
    if (aggregates.categoryBreakdown.length === 0) {
      return c.json({
        insights: [
          'Add some income and expense items to your budget to see AI-powered insights.',
          'Your projected budget will be analyzed to provide personalized financial advice.',
          'Set up recurring bills, income sources, and expenses to get started.'
        ],
        generatedAt: new Date().toISOString()
      });
    }

    // Build AI prompt with aggregates
    const prompt = buildInsightsPrompt(aggregates);

    console.log('[Insights] AI Prompt:', prompt);

    // Use tracked AI provider
    const aiProvider = createTrackedAIProvider(options);
    const aiResponse = await aiProvider.getCompletion(
      pgUser.id,
      'financial-insights',
      [{ role: 'user', content: prompt }],
      'minimal', // Use Flash-Lite for cost efficiency
      0.8, // Higher temperature for creative insights
      c.get('correlationId')
    );

    console.log('[Insights] AI Response:', aiResponse.content);

    // Parse insights from AI response
    const insights = parseInsightsFromAI(aiResponse.content);

    console.log('[Insights] Parsed Insights:', JSON.stringify(insights, null, 2));

    return c.json({
      insights,
      generatedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error('Error generating financial insights:', error);
    throw new HTTPException(500, {
      message: 'Failed to generate insights'
    });
  }
});

/**
 * POST /api/insights/analyze
 *
 * Combined endpoint that generates both opportunities AND financial insights
 * in a single AI request. This reduces AI costs by 50% and ensures data consistency.
 *
 * Security:
 * - Requires authentication
 * - User can only analyze their own budget
 *
 * Request Body:
 * {
 *   "budgetId": "uuid"
 * }
 *
 * Response:
 * {
 *   "insights": string[],
 *   "opportunities": OpportunityResult[],
 *   "generatedAt": string,
 *   "cacheExpiry": string
 * }
 */
router.post('/analyze', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = FinancialSummaryRequestSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid request data',
      cause: validationResult.error
    });
  }

  const { budgetId } = validationResult.data;

  try {
    // SECURITY: Verify budget access before querying data
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId, user.email);

    if (!hasAccess) {
      throw new HTTPException(403, { message: 'Access denied to this budget' });
    }

    // Calculate comprehensive financial aggregates
    const insightsRepository = createInsightsRepository(options);
    const aggregates = await insightsRepository.calculateFinancialAggregates(budgetId);

    // Check if we have enough data
    if (aggregates.categoryBreakdown.length === 0) {
      return c.json({
        insights: [
          'Add some income and expense items to your budget to see AI-powered insights.',
          'Your projected budget will be analyzed to provide personalized financial advice.',
          'Set up recurring bills, income sources, and expenses to get started.'
        ],
        opportunities: [],
        generatedAt: new Date().toISOString(),
        cacheExpiry: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      });
    }

    // Get available affiliate programs
    const affiliatesRepository = new AffiliatesRepository(sql);
    const affiliates = await affiliatesRepository.findByTier(1);

    // Build combined AI prompt (insights + opportunities)
    const prompt = buildCombinedPrompt(aggregates, affiliates);

    console.log('[Combined Analysis] ========== AI PROMPT ==========');
    console.log(prompt);
    console.log('[Combined Analysis] ========== END PROMPT ==========');
    console.log('[Combined Analysis] Prompt length:', prompt.length, 'characters');

    // Use tracked AI provider
    const aiProvider = createTrackedAIProvider(options);
    const aiResponse = await aiProvider.getCompletion(
      pgUser.id,
      'combined-insights-opportunities',
      [{ role: 'user', content: prompt }],
      'minimal', // Use Flash-Lite for cost efficiency
      0.8, // Higher temperature for creative insights
      c.get('correlationId')
    );

    console.log('[Combined Analysis] ========== AI RESPONSE ==========');
    console.log(aiResponse.content);
    console.log('[Combined Analysis] ========== END RESPONSE ==========');
    console.log('[Combined Analysis] Response length:', aiResponse.content.length, 'characters');

    // Parse combined response
    const parsed = parseCombinedResponse(aiResponse.content);

    console.log('[Combined Analysis] ========== PARSED RESULT ==========');
    console.log(JSON.stringify(parsed, null, 2));
    console.log('[Combined Analysis] ========== END PARSED ==========');
    console.log('[Combined Analysis] Summary:', {
      insightsCount: parsed.insights.length,
      opportunitiesCount: parsed.opportunities.length,
      opportunityDetails: parsed.opportunities.map(o => ({
        id: o.id,
        triggered: o.triggered,
        savings: o.savings,
        timeframe: o.timeframe
      }))
    });

    // Calculate cache expiry (24 hours from now)
    const cacheExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    return c.json({
      insights: parsed.insights,
      opportunities: parsed.opportunities,
      generatedAt: new Date().toISOString(),
      cacheExpiry
    });

  } catch (error) {
    console.error('Error generating combined analysis:', error);
    throw new HTTPException(500, {
      message: 'Failed to generate analysis'
    });
  }
});

/**
 * Build AI prompt with financial aggregates
 */
function buildInsightsPrompt(aggregates: FinancialAggregates): string {
  const formatCurrency = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  let prompt = `You are a financial advisor analyzing a user's PROJECTED budget data. Generate 5-8 actionable insights as bullet points.

# GUIDELINES
- Be specific with numbers (e.g., "Your projected grocery spending is $450/month")
- Focus on: patterns, risks, opportunities, actionable advice
- Be encouraging but honest
- Prioritize the most important or surprising findings
- Keep each insight to 1-2 sentences
- Use simple language, avoid jargon
- This is PROJECTED data (next 6 months), not historical

# PROJECTED FINANCIAL DATA (Next 6 Months)

## Monthly Projections:
${aggregates.monthlyTotals.map(m =>
  `- ${m.month}: Income ${formatCurrency(m.income)}, Expenses ${formatCurrency(m.expenses)}, ${m.surplus >= 0 ? 'Surplus' : 'Deficit'} ${formatCurrency(Math.abs(m.surplus))}`
).join('\n')}

## Category Breakdown (Projected Annual):
${aggregates.categoryBreakdown.slice(0, 10).map(c =>
  `- ${c.category} (${c.itemCount} items): ${formatCurrency(c.avgPerMonth)}/month projected`
).join('\n')}

## Account Balances:
- Total Accounts: ${aggregates.accountSummary.totalAccounts}
- Checking Balance: ${formatCurrency(aggregates.accountSummary.checkingBalance)}
- Savings Balance: ${formatCurrency(aggregates.accountSummary.savingsBalance)}
${aggregates.accountSummary.otherBalance > 0 ? `- Other Accounts: ${formatCurrency(aggregates.accountSummary.otherBalance)}` : ''}

## Spending Patterns:
- Recurring Expenses: ${formatCurrency(aggregates.spendingPatterns.recurringExpensesTotal)}/month
- One-Time Expenses: ${formatCurrency(aggregates.spendingPatterns.oneTimeExpensesTotal)} projected
- Subscriptions: ${aggregates.spendingPatterns.subscriptionCount} active (${formatCurrency(aggregates.spendingPatterns.subscriptionTotal)}/month)
- Top Expenses: ${aggregates.spendingPatterns.largestExpenses.slice(0, 5).map(e => `${e.name} (${formatCurrency(e.amount)})`).join(', ')}

## Income & Savings:
- Projected Monthly Income: ${formatCurrency(aggregates.incomeStability.avgMonthlyIncome)}
- Recurring Income: ${aggregates.incomeStability.recurringIncomePercent}% (${aggregates.incomeStability.recurringIncomeCount} sources)
- Projected Monthly Savings: ${formatCurrency(aggregates.savingsMetrics.avgMonthlySavings)}
- Savings Rate: ${aggregates.savingsMetrics.savingsRate}%

${aggregates.debtMetrics.debtItemCount > 0 ? `## Debt:
- Monthly Debt Payments: ${formatCurrency(aggregates.debtMetrics.totalMonthlyDebtPayments)}
- Debt-to-Income Ratio: ${aggregates.debtMetrics.debtToIncomeRatio}%
- Debt Items: ${aggregates.debtMetrics.debtItemCount}` : ''}

Generate 5-8 bullet point insights. Format as plain text bullet points (start each with "•"). Do NOT use JSON format. Be creative and find interesting patterns in this projected budget.`;

  return prompt;
}

/**
 * Parse insights from AI response
 * Handles both JSON array format and plain text bullet points
 */
function parseInsightsFromAI(aiResponse: string): string[] {
  try {
    // Try parsing as JSON first (AI provider forces JSON format)
    const parsed = JSON.parse(aiResponse);

    if (Array.isArray(parsed)) {
      // Extract "insight" field from each object
      return parsed
        .map(item => item.insight || item.text || item.content)
        .filter(text => text && text.length > 10)
        .slice(0, 8);
    }
  } catch {
    // Fall back to text parsing if JSON parse fails
  }

  // Fallback: Parse as plain text bullet points
  const lines = aiResponse.split('\n').filter(line => line.trim());
  const insights: string[] = [];

  for (const line of lines) {
    let cleaned = line.trim()
      .replace(/^[•\-*]\s*/, '') // Remove bullet markers
      .replace(/^\d+\.\s*/, '') // Remove numbered list markers
      .replace(/^"[^"]+?":\s*"?/, '') // Remove any JSON key like "insight": or "pattern_risk":
      .replace(/^"/, '') // Remove leading quote
      .replace(/"[,\s]*$/, ''); // Remove trailing quote with optional comma

    if (cleaned.length > 10) { // Filter out very short lines
      insights.push(cleaned);
    }
  }

  return insights.slice(0, 8);
}

/**
 * Build combined prompt for insights + opportunities
 * This reduces AI costs by 50% compared to separate calls
 */
function buildCombinedPrompt(aggregates: FinancialAggregates, affiliates: AffiliateWithDetails[]): string {
  const formatCurrency = (cents: number) => `$${(cents / 100).toFixed(2)}`;

  const prompt = `You are a financial advisor analyzing a user's budget. Generate BOTH financial insights AND affiliate opportunities.

**IMPORTANT - ALL MONETARY VALUES BELOW ARE IN US DOLLARS, NOT CENTS**

# PROJECTED FINANCIAL DATA (Next 6 Months)

## Monthly Projections:
${aggregates.monthlyTotals.map(m =>
  `- ${m.month}: Income ${formatCurrency(m.income)}, Expenses ${formatCurrency(m.expenses)}, ${m.surplus >= 0 ? 'Surplus' : 'Deficit'} ${formatCurrency(Math.abs(m.surplus))}`
).join('\n')}

## Category Breakdown:
${aggregates.categoryBreakdown.slice(0, 10).map(c =>
  `- ${c.category} (${c.itemCount} items): ${formatCurrency(c.avgPerMonth)}/month`
).join('\n')}

## Account Balances:
- Total Accounts: ${aggregates.accountSummary.totalAccounts}
- Checking: ${formatCurrency(aggregates.accountSummary.checkingBalance)}
- Savings: ${formatCurrency(aggregates.accountSummary.savingsBalance)}
${aggregates.accountSummary.otherBalance > 0 ? `- Other: ${formatCurrency(aggregates.accountSummary.otherBalance)}` : ''}

## Spending Patterns:
- Recurring Expenses: ${formatCurrency(aggregates.spendingPatterns.recurringExpensesTotal)}/month
- Subscriptions: ${aggregates.spendingPatterns.subscriptionCount} active (${formatCurrency(aggregates.spendingPatterns.subscriptionTotal)}/month)
- Top Expenses: ${aggregates.spendingPatterns.largestExpenses.slice(0, 5).map(e => `${e.name} (${formatCurrency(e.amount)})`).join(', ')}

## Income & Savings:
- Monthly Income: ${formatCurrency(aggregates.incomeStability.avgMonthlyIncome)}
- Savings Rate: ${aggregates.savingsMetrics.savingsRate}%

${aggregates.debtMetrics.debtItemCount > 0 ? `## Debt:
- Monthly Payments: ${formatCurrency(aggregates.debtMetrics.totalMonthlyDebtPayments)}
- Debt-to-Income: ${aggregates.debtMetrics.debtToIncomeRatio}%` : ''}

# AVAILABLE AFFILIATE OPPORTUNITIES (${affiliates.length} programs)

${affiliates.map(a => `
## ${a.name}
- Category: ${a.category}
- Commission: ${formatCurrency(a.commission_amount)} ${a.commission_type}
- Triggers: ${a.trigger_config?.rules || 'Custom AI detection'}
- Message: ${a.message_template}
- Link: ${a.affiliate_link}
`).join('\n')}

# YOUR TASK

Generate a JSON response with TWO sections:

1. **insights**: 5-8 bullet points about the user's financial situation (trends, risks, opportunities, advice)
2. **opportunities**: Array of affiliate programs that match the user's data

# RESPONSE FORMAT (MUST BE VALID JSON)

**CRITICAL**: Return ONLY the raw JSON object. Do NOT wrap it in markdown code blocks or triple backticks.

{
  "insights": [
    "Your monthly deficit of $X needs immediate attention...",
    "Utilities at $X/month seem high, review for savings...",
    "Strong recurring income provides stability..."
  ],
  "opportunities": [
    {
      "id": "affiliate-id-from-above",
      "triggered": true,
      "confidence": 0.95,
      "commission": 7500,
      "savings": 450.00,
      "savingsCalc": "Switching from 0.01% to 4.5% APY on $15,491.85 = $450/year in interest",
      "timeframe": "annual",
      "reason": "User has $15,491.85 in checking, qualifies for high-yield savings",
      "message": "You have $15,491.85 in checking accounts earning little to no interest. A high-yield savings account could earn you approximately $450/year.",
      "dataPoints": {
        "checkingBalance": 15491.85,
        "currentInterest": 0,
        "potentialInterest": 450,
        "affiliateLink": "https://...",
        "name": "CIT Bank High-Yield Savings",
        "category": "banking"
      }
    }
  ]
}

**CRITICAL**: "savings" field must be a DOLLAR amount (e.g., 450.00, NOT 45000 cents)

# GUIDELINES

**For Insights:**
- Be specific with numbers from the data
- Focus on: patterns, risks, opportunities, actionable advice
- Keep each insight to 1-2 sentences
- This is PROJECTED data, not historical

**For Opportunities (CRITICAL - Calculate Real User Savings):**

1. **savings** (REQUIRED, in US DOLLARS as a decimal number):
   - **ONLY calculate if you have ALL required data points**
   - Set to 0 if you cannot calculate accurately (will hide from user)
   - **Format as DOLLARS**: Use 450.00 for $450, NOT 45000
   - Examples: 114.71 (not 11471), 1250.50 (not 125050), 38.99 (not 3899)

   **Can Calculate (show dollar amounts):**
   - High-yield savings: We know checking/savings balances → Calculate interest difference
   - Subscription cancellation: We know subscription costs → Exact annual cost
   - CD rates: We know balance → Calculate interest difference

   **CANNOT Calculate (set to 0, use generic message):**
   - Loan refinancing: We DON'T know current rate, balance, or term → Cannot calculate
   - Debt consolidation: We DON'T know interest rates or balances → Cannot calculate
   - Mortgage refinancing: We DON'T know rate, balance, or term → Cannot calculate
   - Credit cards: We DON'T know balances or rates → Cannot calculate

   **Rules:**
   - If savings = 0, message must be generic: "See if you qualify to save"
   - If savings > 0, message must show specific dollar amount
   - Never guess or assume data you don't have

2. **savingsCalc** (REQUIRED):
   - **If savings > 0:** Show the detailed math
     * Example: "4.5% APY on $10,000 = $450/year vs. current 0.01% = $1/year. Savings: $449/year"
     * Must use DOLLAR amounts like you see in the input data above

   - **If savings = 0:** Explain why it could help
     * Example: "Refinancing could lower your interest rate and monthly payment. Actual savings depend on your current rate and loan balance."
     * Do NOT make up specific dollar amounts
     * Be honest that savings vary by individual situation

3. **timeframe**:
   - "monthly", "annual", "one-time", or "lifetime"
   - Use "annual" for most calculations

4. **Message & Reason**:
   - Lead with the user's SAVINGS, not the product features
   - Format: "You could save $X/year by [action]"
   - Use the SAME dollar format as the input data above
   - Include actual numbers from their budget

5. **Only trigger if savings are significant**:
   - **Minimum $500/year savings** to show opportunity (use 500.00, NOT 50000)
   - Exception: Subscription cancellations can be $100/year minimum (use 100.00, NOT 10000)
   - Don't recommend products with negligible benefit
   - High confidence (0.8+) requires clear savings calculation
   - If savings < minimum, set triggered to false even if user qualifies

6. **Debt Relief Programs - Special Restrictions**:
   - **ONLY show if ALL conditions are met:**
     * Total account balances < $1,000 (check the dollar amounts above)
     * Monthly debt payments > $500/month (check the dollar amounts above)
     * Debt-to-income ratio > 40% - unsustainable debt level
   - If user doesn't meet these criteria, they don't need debt relief
   - Set triggered to false for debt relief programs if conditions not met
   - Categories that are debt relief: "debt", "debt relief", "debt management", "debt consolidation"

**Accuracy Requirements:**
- Use actual interest rates, fees, and costs from affiliate program details
- Account for user's current situation (their current rates, balances, payments)
- Factor in any fees or restrictions
- Be conservative - underestimate rather than overestimate
- If you cannot calculate accurate savings, set estimatedAnnualSavings to 0 and triggered to false

Generate the JSON response now:`;

  return prompt;
}

/**
 * Type for opportunity returned by AI (before conversion)
 */
interface AIOpportunityResponse {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  savings?: number; // AI returns dollars
  savingsCalc?: string;
  timeframe?: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, unknown>;
}

/**
 * Type for opportunity after conversion (sent to frontend)
 */
interface OpportunityResponse {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  savings: number; // Converted to cents
  savingsCalc: string;
  timeframe: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, unknown>;
}

/**
 * Parse combined AI response containing both insights and opportunities
 */
function parseCombinedResponse(aiResponse: string): {
  insights: string[];
  opportunities: OpportunityResponse[];
} {
  try {
    // Strip markdown code blocks if present (AI sometimes wraps JSON in ```json ... ```)
    let jsonString = aiResponse.trim();
    if (jsonString.startsWith('```json')) {
      jsonString = jsonString.replace(/^```json\s*\n/, '').replace(/\n```\s*$/, '');
    } else if (jsonString.startsWith('```')) {
      jsonString = jsonString.replace(/^```\s*\n/, '').replace(/\n```\s*$/, '');
    }

    const parsed = JSON.parse(jsonString) as {
      insights?: unknown;
      opportunities?: unknown;
    };

    return {
      insights: Array.isArray(parsed.insights)
        ? (parsed.insights as unknown[])
            .filter((i): i is string => typeof i === 'string' && i.length > 10)
            .slice(0, 8)
        : [],
      opportunities: Array.isArray(parsed.opportunities)
        ? (parsed.opportunities as AIOpportunityResponse[])
            .filter((o) => o.id && o.triggered !== undefined)
            .map((o): OpportunityResponse => ({
              ...o,
              // Convert dollars to cents for storage
              // AI returns savings in dollars (e.g., 450.00)
              // Frontend expects savings in cents (e.g., 45000)
              savings: o.savings
                ? Math.round(o.savings * 100)
                : 0,
              savingsCalc: o.savingsCalc || '',
              timeframe: o.timeframe || 'annual',
            }))
        : []
    };
  } catch (error) {
    console.error('[Combined Analysis] Failed to parse AI response:', error);
    console.error('[Combined Analysis] Raw response:', aiResponse);

    // Return empty arrays on parse failure
    return {
      insights: ['Unable to generate insights. Please try again.'],
      opportunities: []
    };
  }
}

export default router;
