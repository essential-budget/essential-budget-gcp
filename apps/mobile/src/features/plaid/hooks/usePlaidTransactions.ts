import { useState, useCallback } from 'react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { TransactionSyncResponse } from '@my-eb-app/shared/schemas/plaid';

interface FetchTransactionsOptions {
  accountIds: string[];
  /** Suppress success/info toasts (useful when caller shows its own UI) */
  suppressToast?: boolean;
}

interface PlaidTransactionError {
  type: 'ITEM_LOGIN_REQUIRED' | 'RATE_LIMIT' | 'GENERIC';
  message: string;
  itemId?: string;
  institutionName?: string;
}

interface UsePlaidTransactionsReturn {
  /** Fetches transactions for selected accounts */
  fetchTransactions: (options: FetchTransactionsOptions) => Promise<TransactionSyncResponse | null>;
  /** Whether transactions are being fetched */
  loading: boolean;
  /** Error from fetching */
  error: PlaidTransactionError | null;
  /** Last successful sync response */
  lastResponse: TransactionSyncResponse | null;
  /** Resets error state */
  resetError: () => void;
}

/**
 * Hook for fetching Plaid transactions.
 *
 * Usage:
 * ```tsx
 * const { fetchTransactions, loading, error, lastResponse } = usePlaidTransactions();
 *
 * const handleFetch = async () => {
 *   const result = await fetchTransactions({
 *     accountIds: selectedAccountIds,
 *   });
 *
 *   if (result) {
 *     // Pass transactions to matching flow
 *     startMatching(result.transactions);
 *   }
 * };
 * ```
 */
export function usePlaidTransactions(): UsePlaidTransactionsReturn {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<PlaidTransactionError | null>(null);
  const [lastResponse, setLastResponse] = useState<TransactionSyncResponse | null>(null);
  const { presentSuccess, presentWarning, presentError, presentInfo } = useAppToast();

  const fetchTransactions = useCallback(
    async (options: FetchTransactionsOptions): Promise<TransactionSyncResponse | null> => {
      if (options.accountIds.length === 0) {
        setError({
          type: 'GENERIC',
          message: 'Please select at least one account',
        });
        return null;
      }

      if (options.accountIds.length > 3) {
        setError({
          type: 'GENERIC',
          message: 'Maximum 3 accounts can be selected',
        });
        return null;
      }

      setLoading(true);
      setError(null);

      try {
        const response = await fetchWithAuth('/api/plaid/transactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            accountIds: options.accountIds,
          }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));

          // Handle re-authentication required
          if (response.status === 409) {
            try {
              const parsed = JSON.parse(errorData.message);
              if (parsed.error === 'ITEM_LOGIN_REQUIRED') {
                setError({
                  type: 'ITEM_LOGIN_REQUIRED',
                  message: `Your ${parsed.institutionName || 'bank'} connection needs to be updated`,
                  itemId: parsed.itemId,
                  institutionName: parsed.institutionName,
                });
                return null;
              }
            } catch {
              // Not the expected format, fall through
            }
          }

          // Handle rate limit
          if (response.status === 429) {
            setError({
              type: 'RATE_LIMIT',
              message: 'Too many requests. Please try again in a few minutes.',
            });
            presentWarning('Too many requests. Please try again later.');
            return null;
          }

          // Generic error
          setError({
            type: 'GENERIC',
            message: errorData.message || 'Failed to fetch transactions',
          });
          return null;
        }

        const data: TransactionSyncResponse = await response.json();
        setLastResponse(data);

        // Show summary toast (unless suppressed)
        if (!options.suppressToast) {
          if (data.summary.newCount > 0) {
            presentSuccess(
              `Found ${data.summary.newCount} new transaction${data.summary.newCount === 1 ? '' : 's'}`
            );
          } else {
            presentInfo('No new transactions found');
          }
        }

        return data;
      } catch (err) {
        const fetchError = err instanceof Error ? err : new Error('Unknown error');
        setError({
          type: 'GENERIC',
          message: fetchError.message,
        });
        presentError('Network error. Please check your connection.');
        return null;
      } finally {
        setLoading(false);
      }
    },
    [presentSuccess, presentWarning, presentError, presentInfo]
  );

  const resetError = useCallback(() => {
    setError(null);
  }, []);

  return {
    fetchTransactions,
    loading,
    error,
    lastResponse,
    resetError,
  };
}

export type { PlaidTransactionError };
