/**
 * Account Analytics Service
 *
 * Analyzes user account history to provide financial health metrics.
 * Single Responsibility: Calculate account balance trends and volatility from historical data.
 */

import { BaseRepository } from '../repositories/base.repository';
import type { ItemEvent } from './offer-analyzer.service';

export interface AccountAnalytics {
  accountName: string;
  currentBalance: number;
  lowestBalance: number;
  highestBalance: number;
  avgBalance: number;
  volatilityScore: number; // 0-100, higher = more volatile
  daysAnalyzed: number;
}

export interface FinancialHealthMetrics {
  accounts: AccountAnalytics[];
  overallLowestBalance: number;
  overallHighestBalance: number;
  overallAvgBalance: number;
  criticallyLowDays: number; // Days where total balance < $100
  trendDirection: 'improving' | 'declining' | 'stable';
}

interface HistoryTransaction {
  account_name: string;
  paid_date: string;
  amount: number;
}

export class AccountAnalyticsService extends BaseRepository<unknown> {
  /**
   * Calculate account analytics from historical data
   * Analyzes last 90 days of history to provide financial health metrics
   */
  async calculateMetrics(
    userId: string,
    budgetId: string,
    itemEvents: ItemEvent[],
  ): Promise<FinancialHealthMetrics> {
    try {
      // Extract unique account names from current state
      const accountNames = new Set<string>();
      const currentBalances = new Map<string, number>();

      itemEvents.forEach((event) => {
        if (event.account) {
          accountNames.add(event.account.nm);
          currentBalances.set(event.account.nm, event.account.bal);
        }
      });

      // If no accounts, return empty analysis
      if (accountNames.size === 0) {
        return this.getEmptyMetrics();
      }

      // Fetch last 90 days of transactions
      const transactions = await this.fetchAccountTransactions(
        budgetId,
        accountNames,
      );

      // Group transactions by account
      const accountTransactions = this.groupTransactionsByAccount(transactions);

      // Calculate analytics per account
      const accountAnalytics = this.calculatePerAccountMetrics(
        accountNames,
        currentBalances,
        accountTransactions,
      );

      // Calculate overall metrics
      return this.calculateOverallMetrics(accountAnalytics);
    } catch (error) {
      console.error('Error calculating account analytics:', error);
      return this.getEmptyMetrics();
    }
  }

  /**
   * Fetch transaction history for given accounts (last 90 days)
   * NOTE: budget_id filter is required for partition pruning after history table partitioning
   */
  private async fetchAccountTransactions(
    budgetId: string,
    accountNames: Set<string>,
  ): Promise<HistoryTransaction[]> {
    return await this.sqlClient<HistoryTransaction[]>`
      SELECT
        account_name,
        paid_date,
        amount
      FROM history
      WHERE
        budget_id = ${budgetId}
        AND account_name IN ${this.sqlClient(Array.from(accountNames))}
        AND paid_date >= NOW() - INTERVAL '90 days'
        AND status = 'R'
      ORDER BY paid_date ASC
    `;
  }

  /**
   * Group transactions by account name
   */
  private groupTransactionsByAccount(
    transactions: HistoryTransaction[],
  ): Map<string, Array<{ date: Date; amount: number }>> {
    const grouped = new Map<string, Array<{ date: Date; amount: number }>>();

    transactions.forEach((row) => {
      if (!grouped.has(row.account_name)) {
        grouped.set(row.account_name, []);
      }
      grouped.get(row.account_name)!.push({
        date: new Date(row.paid_date),
        amount: row.amount,
      });
    });

    return grouped;
  }

  /**
   * Calculate metrics for each account
   */
  private calculatePerAccountMetrics(
    accountNames: Set<string>,
    currentBalances: Map<string, number>,
    accountTransactions: Map<string, Array<{ date: Date; amount: number }>>,
  ): AccountAnalytics[] {
    const accountAnalytics: AccountAnalytics[] = [];

    for (const accountName of accountNames) {
      const transactions = accountTransactions.get(accountName) || [];
      const currentBalance = currentBalances.get(accountName) || 0;

      if (transactions.length === 0) {
        // No history - use current balance only
        accountAnalytics.push({
          accountName,
          currentBalance,
          lowestBalance: currentBalance,
          highestBalance: currentBalance,
          avgBalance: currentBalance,
          volatilityScore: 0,
          daysAnalyzed: 0,
        });
        continue;
      }

      // Reconstruct balance history by working backwards from current balance
      const balanceHistory = this.reconstructBalanceHistory(
        currentBalance,
        transactions,
      );

      // Calculate metrics
      const lowestBalance = Math.min(...balanceHistory);
      const highestBalance = Math.max(...balanceHistory);
      const avgBalance =
        balanceHistory.reduce((sum, b) => sum + b, 0) / balanceHistory.length;

      // Volatility: standard deviation normalized to 0-100 scale
      const volatilityScore = this.calculateVolatilityScore(
        balanceHistory,
        avgBalance,
      );

      accountAnalytics.push({
        accountName,
        currentBalance,
        lowestBalance,
        highestBalance,
        avgBalance: Math.round(avgBalance),
        volatilityScore,
        daysAnalyzed: transactions.length,
      });
    }

    return accountAnalytics;
  }

  /**
   * Reconstruct historical balances by working backwards from current balance
   */
  private reconstructBalanceHistory(
    currentBalance: number,
    transactions: Array<{ date: Date; amount: number }>,
  ): number[] {
    const balanceHistory: number[] = [currentBalance];
    let runningBalance = currentBalance;

    // Work backwards through transactions
    for (let i = transactions.length - 1; i >= 0; i--) {
      runningBalance -= transactions[i].amount;
      balanceHistory.unshift(runningBalance);
    }

    return balanceHistory;
  }

  /**
   * Calculate volatility score (standard deviation normalized to 0-100)
   */
  private calculateVolatilityScore(
    balanceHistory: number[],
    avgBalance: number,
  ): number {
    const variance =
      balanceHistory.reduce((sum, b) => sum + Math.pow(b - avgBalance, 2), 0) /
      balanceHistory.length;
    const stdDev = Math.sqrt(variance);
    return Math.min(100, Math.round((stdDev / Math.max(1, avgBalance)) * 100));
  }

  /**
   * Calculate overall metrics from per-account analytics
   */
  private calculateOverallMetrics(
    accountAnalytics: AccountAnalytics[],
  ): FinancialHealthMetrics {
    const overallLowestBalance = Math.min(
      ...accountAnalytics.map((a) => a.lowestBalance),
    );
    const overallHighestBalance = Math.max(
      ...accountAnalytics.map((a) => a.highestBalance),
    );
    const overallAvgBalance = Math.round(
      accountAnalytics.reduce((sum, a) => sum + a.avgBalance, 0) /
        accountAnalytics.length,
    );

    // Count critically low days (reconstructed total balance < $100)
    const criticallyLowDays = 0; // Simplified for now - would need daily reconstruction

    // Determine trend direction
    const recentAvg =
      accountAnalytics.reduce((sum, a) => sum + a.currentBalance, 0) /
      accountAnalytics.length;
    const historicalAvg = overallAvgBalance;
    const trendDirection =
      recentAvg > historicalAvg * 1.1
        ? 'improving'
        : recentAvg < historicalAvg * 0.9
          ? 'declining'
          : 'stable';

    return {
      accounts: accountAnalytics,
      overallLowestBalance,
      overallHighestBalance,
      overallAvgBalance,
      criticallyLowDays,
      trendDirection,
    };
  }

  /**
   * Return empty metrics (used when no accounts or on error)
   */
  private getEmptyMetrics(): FinancialHealthMetrics {
    return {
      accounts: [],
      overallLowestBalance: 0,
      overallHighestBalance: 0,
      overallAvgBalance: 0,
      criticallyLowDays: 0,
      trendDirection: 'stable',
    };
  }
}

/**
 * Factory function to create service instance
 */
export function createAccountAnalyticsService(
  options?: import('../repositories/base.repository').RepositoryOptions,
): AccountAnalyticsService {
  return new AccountAnalyticsService(options);
}
