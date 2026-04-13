import { useState, useCallback, useEffect, useRef } from 'react';
import {
  usePlaidLink as useReactPlaidLink,
  PlaidLinkOnSuccess,
  PlaidLinkOptions,
} from 'react-plaid-link';
import { useIonToast } from '@ionic/react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

interface UsePlaidReauthOptions {
  itemId: string;
  onSuccess?: () => void;
  onError?: (error: Error) => void;
}

interface UsePlaidReauthReturn {
  /** Opens Plaid Link in update mode */
  startReauth: () => Promise<void>;
  /** Whether re-auth is in progress */
  loading: boolean;
  /** Error from re-auth process */
  error: Error | null;
}

/**
 * Hook for re-authenticating a Plaid item that requires update.
 * Opens Plaid Link in update mode and verifies the connection after completion.
 */
export function usePlaidReauth({
  itemId,
  onSuccess,
  onError,
}: UsePlaidReauthOptions): UsePlaidReauthReturn {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [presentToast] = useIonToast();

  // Refs to track pending operations and latest callbacks
  const pendingOpenRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  // Keep refs updated with latest callbacks
  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
  }, [onSuccess, onError]);

  /**
   * Fetches a refresh link token for update mode
   */
  const fetchRefreshToken = useCallback(async (): Promise<string | null> => {
    try {
      const response = await fetchWithAuth('/api/plaid/refresh-link-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to start re-authentication');
      }

      const data = await response.json();
      return data.linkToken;
    } catch (err) {
      throw err instanceof Error ? err : new Error('Unknown error');
    }
  }, [itemId]);

  /**
   * Verifies the re-authentication was successful
   */
  const verifyUpdate = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetchWithAuth('/api/plaid/verify-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }),
      });

      if (!response.ok) {
        return false;
      }

      const data = await response.json();
      return data.success && data.status === 'active';
    } catch {
      return false;
    }
  }, [itemId]);

  /**
   * Handles successful Plaid Link completion
   */
  const handleSuccess: PlaidLinkOnSuccess = useCallback(
    async () => {
      // In update mode, Plaid Link doesn't return a new public token
      // We just need to verify the update was successful
      setLoading(true);

      try {
        const verified = await verifyUpdate();

        if (verified) {
          await presentToast({
            message: 'Bank connection updated successfully',
            color: 'success',
            duration: 3000,
          });
          onSuccessRef.current?.();
        } else {
          throw new Error('Re-authentication could not be verified');
        }
      } catch (err) {
        const verifyError = err instanceof Error ? err : new Error('Unknown error');
        setError(verifyError);
        onErrorRef.current?.(verifyError);
        await presentToast({
          message: verifyError.message,
          color: 'danger',
          duration: 4000,
        });
      } finally {
        setLoading(false);
        setLinkToken(null);
      }
    },
    [verifyUpdate, presentToast]
  );

  // Configure Plaid Link for update mode
  const plaidConfig: PlaidLinkOptions = {
    token: linkToken,
    onSuccess: handleSuccess,
    onExit: (plaidError) => {
      if (plaidError) {
        setError(new Error(plaidError.display_message || 'Re-authentication cancelled'));
      }
      setLoading(false);
      setLinkToken(null);
    },
  };

  const { open, ready } = useReactPlaidLink(plaidConfig);

  // When ready becomes true and we have a pending open request, open the link
  useEffect(() => {
    if (ready && linkToken && pendingOpenRef.current) {
      pendingOpenRef.current = false;
      open();
    }
  }, [ready, linkToken, open]);

  /**
   * Starts the re-authentication process
   */
  const startReauth = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const token = await fetchRefreshToken();
      if (!token) {
        throw new Error('Failed to get re-authentication token');
      }

      setLinkToken(token);
      pendingOpenRef.current = true;
      // The useEffect above will handle opening when ready becomes true
    } catch (err) {
      const startError = err instanceof Error ? err : new Error('Unknown error');
      setError(startError);
      setLoading(false);
      await presentToast({
        message: startError.message,
        color: 'danger',
        duration: 4000,
      });
    }
  }, [fetchRefreshToken, presentToast]);

  return {
    startReauth,
    loading,
    error,
  };
}
