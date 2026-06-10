import { useState, useCallback, useEffect } from 'react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type {
  GetAccountsResponse,
  PlaidItem,
} from '@my-eb-app/shared/schemas/plaid';

interface UsePlaidAccountsReturn {
  /** List of connected Plaid items with accounts */
  items: PlaidItem[];
  /** Whether accounts are being fetched */
  loading: boolean;
  /** Error from fetching accounts */
  error: Error | null;
  /** Refreshes the accounts list */
  refresh: () => Promise<void>;
  /** Whether user has any connected accounts */
  hasConnectedAccounts: boolean;
}

/**
 * Hook for fetching and managing connected Plaid accounts.
 *
 * @param enabled - When false, skips the initial fetch and returns empty results.
 *   Use this to prevent unnecessary API calls when the user doesn't have Plaid access.
 *   Defaults to true for backward compatibility.
 */
export function usePlaidAccounts(enabled = true): UsePlaidAccountsReturn {
  const [items, setItems] = useState<PlaidItem[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<Error | null>(null);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/plaid/accounts', {
        method: 'GET',
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));

        if (response.status === 403) {
          // Not premium - return empty list
          setItems([]);
          return;
        }

        throw new Error(
          errorData.message || 'Failed to fetch connected accounts',
        );
      }

      const data: GetAccountsResponse = await response.json();
      setItems(data.items);
    } catch (err) {
      const fetchError =
        err instanceof Error ? err : new Error('Unknown error');
      setError(fetchError);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch on mount only when enabled
  useEffect(() => {
    if (enabled) {
      fetchAccounts();
    }
  }, [fetchAccounts, enabled]);

  return {
    items,
    loading,
    error,
    refresh: fetchAccounts,
    hasConnectedAccounts:
      items.length > 0 && items.some((item) => item.accounts.length > 0),
  };
}
