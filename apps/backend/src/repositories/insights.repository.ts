import { BaseRepository } from './base.repository';

/**
 * InsightsRepository - Handles data aggregation for AI-powered financial insights
 *
 * Single Responsibility: Query and aggregate budget data for insights generation
 */

export interface FinancialAggregates {
  monthlyTotals: Array<{
    month: string;
    income: number;
    expenses: number;
    surplus: number;
  }>;
  categoryBreakdown: Array<{
    category: string;
    type: 'I' | 'E' | 'T';
    total: number;
    avgPerMonth: number;
    itemCount: number;
  }>;
  accountSummary: {
    totalAccounts: number;
    checkingBalance: number;
    savingsBalance: number;
    otherBalance: number;
  };
  spendingPatterns: {
    recurringExpensesTotal: number;
    oneTimeExpensesTotal: number;
    largestExpenses: Array<{ name: string; amount: number; category: string }>;
    subscriptionCount: number;
    subscriptionTotal: number;
  };
  incomeStability: {
    avgMonthlyIncome: number;
    recurringIncomePercent: number;
    recurringIncomeCount: number;
  };
  savingsMetrics: {
    avgMonthlySavings: number;
    savingsRate: number;
  };
  debtMetrics: {
    totalMonthlyDebtPayments: number;
    debtToIncomeRatio: number;
    debtItemCount: number;
  };
}

export class InsightsRepository extends BaseRepository<unknown> {
  /**
   * Calculate comprehensive financial aggregates for AI analysis
   * Uses projected data from items and schedules (not history)
   *
   * SECURITY: Caller must verify budget access before calling this method
   */
  async calculateFinancialAggregates(
    budgetId: string
  ): Promise<FinancialAggregates> {
    try {
      // Get items with schedules and categories from the budget
      const items = await this.sqlClient<Array<{
        id: string;
        name: string;
        schedule_amount: number;
        schedule_repeat: boolean;
        category_name: string | null;
        category_type: 'I' | 'E' | 'T' | null;
        account_name: string | null;
      }>>`
        SELECT
          i.id,
          i.name,
          s.amount as schedule_amount,
          s.is_repeating as schedule_repeat,
          c.name as category_name,
          c.type as category_type,
          a.name as account_name
        FROM items i
        LEFT JOIN schedules s ON s.item_id = i.id
        LEFT JOIN categories c ON c.id = i.category_id
        LEFT JOIN accounts a ON a.id = i.account_id
        WHERE i.budget_id = ${budgetId}
      `;

      console.log('[Insights] Query results:', JSON.stringify({
        budgetId,
        itemsCount: items.length,
        items: items.slice(0, 3) // First 3 items for debugging
      }, null, 2));

      // Get accounts with balances
      const accounts = await this.sqlClient<Array<{
        name: string;
        balance: number;
      }>>`
        SELECT name, balance
        FROM accounts
        WHERE budget_id = ${budgetId}
      `;

      // Check if we have enough data
      if (items.length === 0) {
        return {
          monthlyTotals: [],
          categoryBreakdown: [],
          accountSummary: { totalAccounts: 0, checkingBalance: 0, savingsBalance: 0, otherBalance: 0 },
          spendingPatterns: { recurringExpensesTotal: 0, oneTimeExpensesTotal: 0, largestExpenses: [], subscriptionCount: 0, subscriptionTotal: 0 },
          incomeStability: { avgMonthlyIncome: 0, recurringIncomePercent: 0, recurringIncomeCount: 0 },
          savingsMetrics: { avgMonthlySavings: 0, savingsRate: 0 },
          debtMetrics: { totalMonthlyDebtPayments: 0, debtToIncomeRatio: 0, debtItemCount: 0 }
        };
      }

      // Calculate monthly projections (next 12 months)
      // For recurring items, multiply by 12. For one-time, include in month 0 only
      const monthlyIncome = items
        .filter(i => i.category_type === 'I')
        .reduce((sum, i) => sum + (i.schedule_repeat ? i.schedule_amount * 12 : i.schedule_amount), 0) / 12;

      const monthlyExpenses = items
        .filter(i => i.category_type === 'E')
        .reduce((sum, i) => sum + (i.schedule_repeat ? Math.abs(i.schedule_amount) * 12 : Math.abs(i.schedule_amount)), 0) / 12;

      const monthlySurplus = monthlyIncome - monthlyExpenses;

      // Build simple monthly projection (6 months for context)
      const monthlyTotals = Array.from({ length: 6 }, (_, i) => {
        const date = new Date();
        date.setMonth(date.getMonth() + i);
        return {
          month: date.toISOString().slice(0, 7),
          income: Math.round(monthlyIncome),
          expenses: Math.round(monthlyExpenses),
          surplus: Math.round(monthlySurplus)
        };
      });

      // Category breakdown from items
      const categoryMap = new Map<string, { type: 'I' | 'E' | 'T'; total: number; count: number }>();

      for (const item of items) {
        const categoryName = item.category_name || 'Uncategorized';
        const categoryType = item.category_type || 'E';

        if (!categoryMap.has(categoryName)) {
          categoryMap.set(categoryName, { type: categoryType, total: 0, count: 0 });
        }

        const cat = categoryMap.get(categoryName)!;
        // Annualized amount for 12 months
        const annualAmount = item.schedule_repeat ? Math.abs(item.schedule_amount) * 12 : Math.abs(item.schedule_amount);
        cat.total += annualAmount;
        cat.count += 1;
      }

      const categoryBreakdown = Array.from(categoryMap.entries())
        .map(([category, data]) => ({
          category,
          type: data.type,
          total: data.total,
          avgPerMonth: Math.round(data.total / 12),
          itemCount: data.count
        }))
        .sort((a, b) => b.total - a.total);

      // Account summary from current balances
      const checkingBalance = accounts
        .filter(a => a.name.toLowerCase().includes('checking'))
        .reduce((sum, a) => sum + a.balance, 0);

      const savingsBalance = accounts
        .filter(a => a.name.toLowerCase().includes('saving'))
        .reduce((sum, a) => sum + a.balance, 0);

      const otherBalance = accounts
        .filter(a => !a.name.toLowerCase().includes('checking') && !a.name.toLowerCase().includes('saving'))
        .reduce((sum, a) => sum + a.balance, 0);

      // Largest expenses from items
      const largestExpenses = items
        .filter(i => i.category_type === 'E')
        .map(i => ({
          name: i.name,
          amount: Math.abs(i.schedule_amount),
          category: i.category_name || 'Uncategorized'
        }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 10);

      // Detect subscriptions (recurring expenses)
      const subscriptions = items.filter(i =>
        i.category_type === 'E' &&
        i.schedule_repeat === true
      );

      const subscriptionTotal = subscriptions.reduce((sum, s) => sum + Math.abs(s.schedule_amount), 0);

      // Recurring vs one-time expenses
      const recurringExpenses = items
        .filter(i => i.category_type === 'E' && i.schedule_repeat)
        .reduce((sum, i) => sum + Math.abs(i.schedule_amount), 0);

      const oneTimeExpenses = items
        .filter(i => i.category_type === 'E' && !i.schedule_repeat)
        .reduce((sum, i) => sum + Math.abs(i.schedule_amount), 0);

      // Income stability
      const recurringIncome = items.filter(i => i.category_type === 'I' && i.schedule_repeat);
      const recurringIncomeTotal = recurringIncome.reduce((sum, i) => sum + i.schedule_amount, 0);
      const recurringIncomePercent = monthlyIncome > 0 ? (recurringIncomeTotal / monthlyIncome) * 100 : 0;

      // Debt metrics (debt categories)
      const debtCategories = ['debt', 'loan', 'credit', 'mortgage'];
      const debtItems = items.filter(i =>
        i.category_type === 'E' &&
        debtCategories.some(dc => i.category_name?.toLowerCase().includes(dc))
      );

      const totalMonthlyDebtPayments = debtItems
        .filter(i => i.schedule_repeat)
        .reduce((sum, i) => sum + Math.abs(i.schedule_amount), 0);

      const debtToIncomeRatio = monthlyIncome > 0 ? (totalMonthlyDebtPayments / monthlyIncome) * 100 : 0;

      // Savings rate
      const savingsRate = monthlyIncome > 0 ? (monthlySurplus / monthlyIncome) * 100 : 0;

      return {
        monthlyTotals,
        categoryBreakdown,
        accountSummary: {
          totalAccounts: accounts.length,
          checkingBalance: Math.round(checkingBalance),
          savingsBalance: Math.round(savingsBalance),
          otherBalance: Math.round(otherBalance)
        },
        spendingPatterns: {
          recurringExpensesTotal: Math.round(recurringExpenses),
          oneTimeExpensesTotal: Math.round(oneTimeExpenses),
          largestExpenses,
          subscriptionCount: subscriptions.length,
          subscriptionTotal: Math.round(subscriptionTotal)
        },
        incomeStability: {
          avgMonthlyIncome: Math.round(monthlyIncome),
          recurringIncomePercent: Math.round(recurringIncomePercent),
          recurringIncomeCount: recurringIncome.length
        },
        savingsMetrics: {
          avgMonthlySavings: Math.round(monthlySurplus),
          savingsRate: Math.round(savingsRate)
        },
        debtMetrics: {
          totalMonthlyDebtPayments: Math.round(totalMonthlyDebtPayments),
          debtToIncomeRatio: Math.round(debtToIncomeRatio),
          debtItemCount: debtItems.length
        }
      };

    } catch (error) {
      console.error('Error calculating financial aggregates:', error);
      throw error;
    }
  }
}

/**
 * Factory function to create a new InsightsRepository instance
 */
export function createInsightsRepository(
  options?: import('./base.repository').RepositoryOptions
): InsightsRepository {
  return new InsightsRepository(options);
}
