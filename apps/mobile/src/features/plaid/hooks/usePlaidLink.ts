import { useState, useCallback, useEffect, useRef } from 'react';
import {
  usePlaidLink as useReactPlaidLink,
  PlaidLinkOnSuccess,
  PlaidLinkOnExit,
  PlaidLinkOptions,
} from 'react-plaid-link';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import { useAppToast } from '@/core/hooks/useAppToast';
import type {
  CreateLinkTokenResponse,
  ExchangeTokenResponse,
} from '@my-eb-app/shared/schemas/plaid';

/** Number of months of transaction history to fetch */
export type TransactionMonths = 3 | 6 | 12;

interface UsePlaidLinkOptions {
  onSuccess?: (response: ExchangeTokenResponse) => void;
  onExit?: (error: Error | null) => void;
  /** Number of months of transaction history to fetch (default: 6) */
  transactionMonths?: TransactionMonths;
}

interface UsePlaidLinkReturn {
  /** Opens Plaid Link modal */
  openLink: () => void;
  /** Whether the link is ready to open */
  ready: boolean;
  /** Whether link token is being fetched or exchanged */
  loading: boolean;
  /** Error from creating link token or exchanging */
  error: Error | null;
  /** Resets error state */
  resetError: () => void;
}

/**
 * Hook for integrating Plaid Link into the app.
 *
 * Usage:
 * ```tsx
 * const { openLink, ready, loading, error } = usePlaidLink({
 *   onSuccess: (response) => {
 *     console.log('Connected accounts:', response.accounts);
 *   },
 *   onExit: (error) => {
 *     if (error) console.error('Plaid Link error:', error);
 *   },
 * });
 *
 * return (
 *   <button onClick={openLink} disabled={!ready || loading}>
 *     Connect Bank
 *   </button>
 * );
 * ```
 */
export function usePlaidLink(
  options: UsePlaidLinkOptions = {},
): UsePlaidLinkReturn {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { presentError } = useAppToast();

  // Refs to track pending operations
  const pendingOpenRef = useRef(false);
  const onSuccessRef = useRef(options.onSuccess);
  const onExitRef = useRef(options.onExit);

  // Keep refs updated with latest callbacks
  useEffect(() => {
    onSuccessRef.current = options.onSuccess;
    onExitRef.current = options.onExit;
  }, [options.onSuccess, options.onExit]);

  /**
   * Fetches a link token from the backend
   */
  const fetchLinkToken = useCallback(async (): Promise<string | null> => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/plaid/create-link-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transactionMonths: options.transactionMonths ?? 6,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));

        if (response.status === 403) {
          throw new Error('Premium subscription required for bank connections');
        }

        throw new Error(
          (typeof errorData.message === 'string' && errorData.message) ||
            (typeof errorData.error === 'string' && errorData.error) ||
            'Failed to initialize bank connection',
        );
      }

      const data: CreateLinkTokenResponse = await response.json();
      setLinkToken(data.linkToken);
      return data.linkToken;
    } catch (err) {
      const fetchError =
        err instanceof Error ? err : new Error('Unknown error');
      setError(fetchError);
      presentError(fetchError.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [options.transactionMonths, presentError]);

  /**
   * Exchanges public token for access token after successful Link
   */
  const exchangeToken = useCallback(
    async (publicToken: string): Promise<ExchangeTokenResponse | null> => {
      setLoading(true);
      setError(null);

      try {
        const response = await fetchWithAuth('/api/plaid/exchange-token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ publicToken }),
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            (typeof errorData.message === 'string' && errorData.message) ||
              (typeof errorData.error === 'string' && errorData.error) ||
              'Failed to complete bank connection',
          );
        }

        const data: ExchangeTokenResponse = await response.json();
        return data;
      } catch (err) {
        const exchangeError =
          err instanceof Error ? err : new Error('Unknown error');
        setError(exchangeError);
        presentError(exchangeError.message);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [presentError],
  );

  /**
   * Handles successful Plaid Link completion
   */
  const handleSuccess: PlaidLinkOnSuccess = useCallback(
    async (publicToken) => {
      const response = await exchangeToken(publicToken);

      if (response) {
        onSuccessRef.current?.(response);
      }
    },
    [exchangeToken],
  );

  /**
   * Handles Plaid Link exit (user closed or error)
   */
  const handleExit: PlaidLinkOnExit = useCallback((plaidError) => {
    if (plaidError) {
      const exitError = new Error(
        plaidError.display_message ||
          plaidError.error_message ||
          'Plaid Link error',
      );
      setError(exitError);
      onExitRef.current?.(exitError);
    } else {
      onExitRef.current?.(null);
    }
  }, []);

  // Configure Plaid Link
  const plaidConfig: PlaidLinkOptions = {
    token: linkToken,
    onSuccess: handleSuccess,
    onExit: handleExit,
  };

  const { open, ready } = useReactPlaidLink(plaidConfig);

  // When ready becomes true and we have a pending open request, open the link
  useEffect(() => {
    if (ready && pendingOpenRef.current) {
      pendingOpenRef.current = false;
      open();
    }
  }, [ready, open]);

  /**
   * Opens Plaid Link, fetching token first if needed
   */
  const openLink = useCallback(async () => {
    // Guard against double-click while token is being fetched
    if (loading || pendingOpenRef.current) {
      return;
    }

    // If we already have a token and are ready, open immediately
    if (linkToken && ready) {
      open();
      return;
    }

    // If we don't have a token, fetch one
    if (!linkToken) {
      pendingOpenRef.current = true;
      const token = await fetchLinkToken();
      if (!token) {
        pendingOpenRef.current = false;
        return;
      }
      // The useEffect above will handle opening when ready becomes true
      return;
    }

    // If we have a token but not ready yet, mark as pending
    pendingOpenRef.current = true;
  }, [linkToken, fetchLinkToken, ready, open, loading]);

  const resetError = useCallback(() => {
    setError(null);
  }, []);

  return {
    openLink,
    ready: ready && !!linkToken,
    loading,
    error,
    resetError,
  };
}
