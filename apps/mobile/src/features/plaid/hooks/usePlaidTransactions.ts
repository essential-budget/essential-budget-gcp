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

/**
 * Discriminated result from a fetch attempt. The callback also keeps the
 * matching `error` / `lastResponse` state in sync so consumers that render
 * UI from those values keep working, but the discriminated return is what
 * lets a caller branch synchronously on the awaited result without racing
 * a setState.
 */
export type PlaidTransactionsResult =
  | { kind: 'ok'; data: TransactionSyncResponse }
  | { kind: 'error'; error: PlaidTransactionError };

interface UsePlaidTransactionsReturn {
  /** Fetches transactions for selected accounts */
  fetchTransactions: (
    options: FetchTransactionsOptions,
  ) => Promise<PlaidTransactionsResult>;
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
  const [lastResponse, setLastResponse] =
    useState<TransactionSyncResponse | null>(null);
  const { presentSuccess, presentWarning, presentError, presentInfo } =
    useAppToast();

  const fetchTransactions = useCallback(
    async (
      options: FetchTransactionsOptions,
    ): Promise<PlaidTransactionsResult> => {
      if (options.accountIds.length === 0) {
        const err: PlaidTransactionError = {
          type: 'GENERIC',
          message: 'Please select at least one account',
        };
        setError(err);
        return { kind: 'error', error: err };
      }

      // Backend cap is 5 (FetchTransactionsRequestSchema in
      // packages/shared/src/schemas/plaid/index.ts and BudgetCreateDialog's
      // PlaidAccountSelector both allow up to five). The earlier limit of
      // three was inherited from a previous PlaidAccountSelector default
      // and produced a UI/backend mismatch where a budget linked to four
      // or five Plaid accounts could not be synced. See the P2 finding in
      // docs/code-reviews/2026-05-07-plaid-pending-changes-review.md.
      if (options.accountIds.length > 5) {
        const err: PlaidTransactionError = {
          type: 'GENERIC',
          message: 'Maximum 5 accounts can be selected',
        };
        setError(err);
        return { kind: 'error', error: err };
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
          const errorData = (await response.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
            code?: string;
            itemId?: string;
            institutionName?: string;
          };

          // Handle re-authentication required.
          //
          // The backend's global onError handler (see apps/backend/src/index.ts)
          // unwraps `HTTPException.cause` into the response body, so the route
          // produces a flat shape:
          //   { error: 'Bank connection requires re-authentication',
          //     code: 'ITEM_LOGIN_REQUIRED', itemId, institutionName }
          // Older callers expected a JSON-encoded `message` field; that
          // contract was never produced by the route and the fall-through
          // silently dropped the prompt. Read the flat shape directly.
          if (
            response.status === 409 &&
            errorData.code === 'ITEM_LOGIN_REQUIRED'
          ) {
            const err: PlaidTransactionError = {
              type: 'ITEM_LOGIN_REQUIRED',
              message: `Your ${errorData.institutionName || 'bank'} connection needs to be updated`,
              itemId: errorData.itemId,
              institutionName: errorData.institutionName,
            };
            setError(err);
            return { kind: 'error', error: err };
          }

          // Handle rate limit
          if (response.status === 429) {
            const err: PlaidTransactionError = {
              type: 'RATE_LIMIT',
              message: 'Too many requests. Please try again in a few minutes.',
            };
            setError(err);
            presentWarning('Too many requests. Please try again later.');
            return { kind: 'error', error: err };
          }

          // Generic error
          const err: PlaidTransactionError = {
            type: 'GENERIC',
            message:
              errorData.error ||
              errorData.message ||
              'Failed to fetch transactions',
          };
          setError(err);
          return { kind: 'error', error: err };
        }

        const data: TransactionSyncResponse = await response.json();
        setLastResponse(data);

        // Show summary toast (unless suppressed)
        if (!options.suppressToast) {
          if (data.summary.newCount > 0) {
            presentSuccess(
              `Found ${data.summary.newCount} new transaction${data.summary.newCount === 1 ? '' : 's'}`,
            );
          } else {
            presentInfo('No new transactions found');
          }
        }

        return { kind: 'ok', data };
      } catch (rawErr) {
        const fetchError =
          rawErr instanceof Error ? rawErr : new Error('Unknown error');
        const err: PlaidTransactionError = {
          type: 'GENERIC',
          message: fetchError.message,
        };
        setError(err);
        presentError('Network error. Please check your connection.');
        return { kind: 'error', error: err };
      } finally {
        setLoading(false);
      }
    },
    [presentSuccess, presentWarning, presentError, presentInfo],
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
