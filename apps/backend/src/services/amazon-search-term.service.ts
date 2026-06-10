/**
 * Amazon Search Term Service
 *
 * Uses AI to generate relevant Amazon product search terms based on
 * user's spending patterns and budget data.
 *
 * Single Responsibility: AI-powered search term generation for Amazon products
 */

import type { AIMessage } from '../lib/ai-providers';

/**
 * Spending summary for AI analysis
 */
export interface SpendingSummary {
  items: Array<{
    nm: string; // Item name
    amt: number; // Amount in cents
    rec: boolean; // Is recurring
    cat?: string; // Category name
  }>;
  categories: string[]; // Distinct expense category names
  totalBalance: number; // Total account balance in cents
  monthlySpending: number; // Total monthly expenses in cents
}

/**
 * Result from AI search term generation
 */
export interface SearchTermResult {
  terms: string[];
}

/**
 * Service for generating AI-powered Amazon product search terms
 */
export class AmazonSearchTermService {
  /**
   * Build a spending summary from budget data
   */
  static buildSpendingSummary(
    items: Array<{
      nm: string;
      sch: Array<{ amt: number; rep?: boolean }>;
      cat?: string;
    }>,
    categories: Array<{ id: string; nm: string; typ: 'I' | 'E' | 'T' }>,
    accounts: Array<{ nm: string; bal: number }>,
  ): SpendingSummary {
    // Get expense categories only
    const expenseCategories = categories
      .filter((c) => c.typ === 'E')
      .map((c) => c.nm);

    // Build category lookup
    const categoryMap = new Map(categories.map((c) => [c.id, c]));

    // Convert items to summary format, sorted by amount descending
    const itemSummaries = items
      .filter((item) => item.sch.length > 0)
      .map((item) => {
        const category = item.cat ? categoryMap.get(item.cat) : undefined;
        // Use first schedule amount (primary amount)
        const primarySchedule = item.sch[0];
        return {
          nm: item.nm,
          amt: Math.abs(primarySchedule.amt),
          rec: primarySchedule.rep ?? false,
          cat: category?.nm,
        };
      })
      .filter((item) => item.amt > 0)
      .sort((a, b) => b.amt - a.amt);

    // Calculate totals
    const totalBalance = accounts.reduce((sum, acc) => sum + acc.bal, 0);
    const monthlySpending = itemSummaries
      .filter((item) => {
        const cat = categories.find((c) => c.nm === item.cat);
        return cat?.typ === 'E';
      })
      .reduce((sum, item) => sum + item.amt, 0);

    return {
      items: itemSummaries,
      categories: expenseCategories,
      totalBalance,
      monthlySpending,
    };
  }

  /**
   * Generate AI messages for search term generation
   */
  static generateMessages(summary: SpendingSummary): AIMessage[] {
    const systemPrompt = `You are a product recommendation AI analyzing user spending patterns.

# TASK
Generate 5-10 specific Amazon search terms based on the user's spending habits.

# RULES
1. Focus on product categories the user already spends money on
2. Generate specific search terms, not generic categories (e.g., "dog treats" not "pet")
3. Consider recurring vs one-time expenses - recurring items suggest ongoing needs
4. Include related product accessories and consumables
5. Prioritize replenishable items (food, supplies, consumables)
6. Avoid financial products (loans, credit cards, insurance, investments)
7. Avoid services that can't be bought on Amazon (subscriptions, utilities, rent)

# OUTPUT FORMAT
Return ONLY valid JSON with this structure:
{"terms": ["search term 1", "search term 2", ...]}

# EXAMPLES
- User has "Dog Food $80/mo" recurring → "dog food", "dog treats", "pet toys", "dog grooming"
- User has "Baby Supplies $200/mo" → "diapers", "baby wipes", "baby formula", "baby toys"
- User has "Gym Membership $50/mo" → "protein powder", "gym bag", "resistance bands", "workout gloves"
- User has "Coffee Shop $100/mo" → "coffee beans", "coffee maker", "travel mug", "coffee grinder"`;

    // Build user prompt with spending data
    const topItems = summary.items.slice(0, 15);
    const itemsList = topItems
      .map((i) => {
        const amount = (i.amt / 100).toFixed(0);
        const recurring = i.rec ? ' (recurring)' : '';
        const category = i.cat ? ` [${i.cat}]` : '';
        return `- ${i.nm}: $${amount}/mo${recurring}${category}`;
      })
      .join('\n');

    const userPrompt = `# USER SPENDING DATA

## Expense Categories
${summary.categories.length > 0 ? summary.categories.join(', ') : 'None specified'}

## Top Items (by amount)
${itemsList || 'No items found'}

## Financial Context
- Monthly spending: $${(summary.monthlySpending / 100).toFixed(0)}
- Account balance: $${(summary.totalBalance / 100).toFixed(0)}

Generate 5-10 relevant Amazon search terms based on this spending data.`;

    return [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ];
  }

  /**
   * Parse AI response into search terms
   */
  static parseSearchTerms(aiResponse: string): SearchTermResult {
    try {
      // Try to extract JSON from the response
      let jsonStr = aiResponse.trim();

      // Handle case where AI wraps response in markdown code blocks
      const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (jsonMatch) {
        jsonStr = jsonMatch[1].trim();
      }

      const parsed = JSON.parse(jsonStr);

      if (!parsed.terms || !Array.isArray(parsed.terms)) {
        console.error(
          '[AmazonSearchTermService] Invalid response structure:',
          parsed,
        );
        return { terms: [] };
      }

      // Filter and clean terms
      const terms = parsed.terms
        .filter(
          (term: unknown): term is string =>
            typeof term === 'string' && term.trim().length >= 2,
        )
        .map((term: string) => term.trim().toLowerCase())
        .slice(0, 10); // Max 10 terms

      return { terms };
    } catch (error) {
      console.error(
        '[AmazonSearchTermService] Failed to parse AI response:',
        error,
      );
      console.error('[AmazonSearchTermService] Raw response:', aiResponse);
      return { terms: [] };
    }
  }
}
