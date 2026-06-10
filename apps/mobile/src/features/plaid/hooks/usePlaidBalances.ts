import { useState, useCallback, useEffect, useRef } from 'react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { BalanceResponse } from '@my-eb-app/shared/schemas/plaid';

interface PlaidBalance {
  accountId: string;
  budgetAccountId: string | null;
  current: number;
  available: number | null;
  limit: number | null;
  lastUpdated: string | null;
}

interface UsePlaidBalancesReturn {
  /** Balances indexed by plaid account ID */
  balances: Map<string, PlaidBalance>;
  /** Balances indexed by budget account ID (for quick lookup) */
  balancesByBudgetAccount: Map<string, PlaidBalance>;
  /** Whether balances are being fetched */
  loading: boolean;
  /** Error from fetching */
  error: Error | null;
  /** Refreshes balances from Plaid */
  refresh: () => Promise<void>;
  /** Last refresh timestamp */
  lastRefreshed: Date | null;
}

/**
 * Hook for fetching and managing Plaid account balances.
 *
 * Automatically fetches on mount (if user has Plaid accounts).
 * Provides both plaid account ID and budget account ID lookups.
 */
/**
 * @param enabled - When false, skips the initial fetch and returns empty results.
 */
export function usePlaidBalances(enabled = true): UsePlaidBalancesReturn {
  const [balances, setBalances] = useState<Map<string, PlaidBalance>>(
    new Map(),
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const isMountedRef = useRef(true);

  const fetchBalances = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/plaid/balances', {
        method: 'GET',
      });

      if (!response.ok) {
        if (response.status === 403) {
          // Not premium - just return empty
          setBalances(new Map());
          return;
        }

        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to fetch balances');
      }

      const data: BalanceResponse = await response.json();

      if (isMountedRef.current) {
        const balanceMap = new Map<string, PlaidBalance>();
        for (const balance of data.balances) {
          balanceMap.set(balance.accountId, balance);
        }
        setBalances(balanceMap);
        setLastRefreshed(new Date());
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err : new Error('Unknown error'));
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  // Fetch on mount only when enabled
  useEffect(() => {
    isMountedRef.current = true;
    if (enabled) {
      fetchBalances();
    }

    return () => {
      isMountedRef.current = false;
    };
  }, [fetchBalances]);

  // Create budget account lookup
  const balancesByBudgetAccount = new Map<string, PlaidBalance>();
  for (const balance of balances.values()) {
    if (balance.budgetAccountId) {
      balancesByBudgetAccount.set(balance.budgetAccountId, balance);
    }
  }

  return {
    balances,
    balancesByBudgetAccount,
    loading,
    error,
    refresh: fetchBalances,
    lastRefreshed,
  };
}
