import { useState, useCallback, useEffect, useRef } from 'react';
import {
  usePlaidLink as useReactPlaidLink,
  PlaidLinkOnSuccess,
  PlaidLinkOptions,
} from 'react-plaid-link';
import { useIonToast } from '@ionic/react';
import { PLAID_ACCOUNT_LIMIT_MESSAGE } from '@my-eb-app/shared';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

/**
 * Watchdog window for Plaid Link's `ready` callback. If `ready` does not
 * fire within this many ms after we set the link token, we treat the SDK
 * as wedged (network failure, CSP block, ad-blocker) and recover into a
 * retryable state rather than leaving the Reconnect button disabled.
 * Plaid's SDK normally reaches `ready` within a couple of seconds.
 */
const PLAID_LINK_READY_TIMEOUT_MS = 15_000;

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
  // Watchdog timer for the case where Plaid Link never reaches `ready=true`
  // (network failure, CSP block, ad-blocker). Without this, `loading` would
  // latch forever and the Reconnect button would stay disabled.
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep refs updated with latest callbacks
  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
  }, [onSuccess, onError]);

  /**
   * Cancel the pending watchdog timer (if any). Idempotent.
   */
  const cancelWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  // Cancel the watchdog on unmount so we don't fire setState on a dead
  // component if the user navigates away during the wait window.
  useEffect(() => {
    return () => {
      cancelWatchdog();
    };
  }, [cancelWatchdog]);

  /**
   * Fetches a refresh link token for update mode.
   *
   * Plaid's update-mode flow does not recover every broken item state. When
   * the bank state requires a full re-link instead (per
   * https://plaid.com/docs/link/update-mode/, e.g. for items where the user
   * revoked permission at the bank), the backend returns a structured 422
   * with code `NEEDS_FRESH_LINK`. The hook surfaces that distinctly so the
   * caller can guide the user to disconnect and re-add the bank rather than
   * the generic "Failed to initialize re-authentication" message that the
   * old generic-error path produced.
   */
  type RefreshTokenResult =
    | { kind: 'ok'; linkToken: string }
    | { kind: 'needs_fresh_link' };

  const fetchRefreshToken =
    useCallback(async (): Promise<RefreshTokenResult> => {
      const response = await fetchWithAuth('/api/plaid/refresh-link-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }),
      });

      if (response.status === 422) {
        const errorData = (await response.json().catch(() => ({}))) as {
          code?: string;
        };
        if (errorData.code === 'NEEDS_FRESH_LINK') {
          return { kind: 'needs_fresh_link' };
        }
      }

      if (!response.ok) {
        // 400 here means our payload didn't match the backend schema (the
        // route uses jsonValidator). That's a client / data-shape bug, not
        // something the user can resolve by typing a different password.
        // Surface a friendly retry-or-contact-support message instead of
        // leaking a backend "Invalid input" string.
        if (response.status === 400) {
          throw new Error(
            'We could not start the bank reconnection. Please refresh and try again, or contact support if it keeps happening.',
          );
        }

        const errorData = (await response.json().catch(() => ({}))) as {
          error?: unknown;
          message?: unknown;
        };
        // Defensive: if the backend response carries an object instead of a
        // string (e.g. a leaked ZodError), `new Error(obj)` would coerce to
        // "[object Object]" in the toast. Only treat string fields as
        // user-facing messages; otherwise fall through to the generic copy.
        const apiMessage =
          typeof errorData.error === 'string'
            ? errorData.error
            : typeof errorData.message === 'string'
              ? errorData.message
              : null;
        throw new Error(apiMessage ?? 'Failed to start re-authentication');
      }

      const data = (await response.json()) as { linkToken: string };
      return { kind: 'ok', linkToken: data.linkToken };
    }, [itemId]);

  /**
   * Verifies the re-authentication was successful and surfaces any
   * accounts the backend filtered for unsupported subtypes (KEEP 10).
   *
   * Pre-fix the verify-update response only returned the linked count.
   * Plaid's update-mode Account Select can include accounts whose type
   * we do not support (depository:checking and depository:savings are
   * supported; anything else is filtered out by the backend). The user
   * would see the count drop with no explanation. Returning the
   * unsupported list lets the hook present an info toast naming what
   * was filtered.
   */
  type UnsupportedAccount = {
    plaidAccountId: string;
    name: string | null;
    subtype: string | null;
  };
  type VerifyUpdateResult = {
    verified: boolean;
    unsupportedAccounts: UnsupportedAccount[];
    overCapAccountCount: number;
  };

  const verifyUpdate = useCallback(async (): Promise<VerifyUpdateResult> => {
    try {
      const response = await fetchWithAuth('/api/plaid/verify-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId }),
      });

      if (!response.ok) {
        return {
          verified: false,
          unsupportedAccounts: [],
          overCapAccountCount: 0,
        };
      }

      const data = (await response.json()) as {
        success?: boolean;
        status?: string;
        unsupportedAccounts?: UnsupportedAccount[];
        overCapAccountCount?: number;
      };
      const overCapAccountCount = Number(data.overCapAccountCount);
      return {
        verified: data.success === true && data.status === 'active',
        unsupportedAccounts: Array.isArray(data.unsupportedAccounts)
          ? data.unsupportedAccounts
          : [],
        overCapAccountCount: Number.isFinite(overCapAccountCount)
          ? overCapAccountCount
          : 0,
      };
    } catch {
      return {
        verified: false,
        unsupportedAccounts: [],
        overCapAccountCount: 0,
      };
    }
  }, [itemId]);

  /**
   * Handles successful Plaid Link completion
   */
  const handleSuccess: PlaidLinkOnSuccess = useCallback(async () => {
    // In update mode, Plaid Link doesn't return a new public token
    // We just need to verify the update was successful
    cancelWatchdog();
    setLoading(true);

    try {
      const result = await verifyUpdate();

      if (result.verified) {
        await presentToast({
          message: 'Bank connection updated successfully',
          color: 'success',
          duration: 3000,
        });
        // KEEP 10: if the backend filtered any accounts for unsupported
        // subtypes, surface that as a follow-up info toast so the
        // user understands why their selected count and the linked
        // count don't match. Supported subtypes are checking and
        // savings (depository accounts).
        if (result.unsupportedAccounts.length > 0) {
          const count = result.unsupportedAccounts.length;
          const noun = count === 1 ? 'account' : 'accounts';
          await presentToast({
            message: `${count} ${noun} could not be linked because the type isn't supported. Only checking and savings accounts are supported.`,
            color: 'warning',
            duration: 7000,
          });
        }
        if (result.overCapAccountCount > 0) {
          await presentToast({
            message: PLAID_ACCOUNT_LIMIT_MESSAGE,
            color: 'warning',
            duration: 7000,
          });
        }
        onSuccessRef.current?.();
      } else {
        throw new Error('Re-authentication could not be verified');
      }
    } catch (err) {
      const verifyError =
        err instanceof Error ? err : new Error('Unknown error');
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
  }, [verifyUpdate, presentToast, cancelWatchdog]);

  // Configure Plaid Link for update mode
  const plaidConfig: PlaidLinkOptions = {
    token: linkToken,
    onSuccess: handleSuccess,
    onExit: (plaidError) => {
      cancelWatchdog();
      if (plaidError) {
        setError(
          new Error(
            plaidError.display_message || 'Re-authentication cancelled',
          ),
        );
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
      cancelWatchdog();
      open();
    }
  }, [ready, linkToken, open, cancelWatchdog]);

  /**
   * Starts the re-authentication process
   */
  const startReauth = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await fetchRefreshToken();

      if (result.kind === 'needs_fresh_link') {
        // The bank cannot be recovered through update mode (most often
        // because the user revoked permission at the bank). Plaid's docs
        // recommend creating a fresh Link token in this case. Inside the
        // app, the user-visible equivalent is to disconnect this bank and
        // add it again from Settings, Linked Accounts. Surface that as a
        // longer-duration toast so the user has time to read the steps.
        setLoading(false);
        await presentToast({
          message:
            "This bank can't be reconnected automatically. Tap the trash icon to disconnect it, then tap the plus icon to add it again.",
          color: 'warning',
          duration: 7000,
        });
        return;
      }

      setLinkToken(result.linkToken);
      pendingOpenRef.current = true;
      // Arm the watchdog. If `ready` does not arrive within
      // PLAID_LINK_READY_TIMEOUT_MS, the SDK is wedged (network blip,
      // CSP block, ad-blocker) and we recover into a retryable state
      // rather than leaving the button disabled forever.
      cancelWatchdog();
      watchdogRef.current = setTimeout(() => {
        watchdogRef.current = null;
        pendingOpenRef.current = false;
        setLinkToken(null);
        setLoading(false);
        void presentToast({
          message: 'Could not open the bank reconnection. Please try again.',
          color: 'warning',
          duration: 5000,
        });
      }, PLAID_LINK_READY_TIMEOUT_MS);
      // The useEffect above will handle opening when ready becomes true
    } catch (err) {
      const startError =
        err instanceof Error ? err : new Error('Unknown error');
      setError(startError);
      setLoading(false);
      await presentToast({
        message: startError.message,
        color: 'danger',
        duration: 4000,
      });
    }
  }, [fetchRefreshToken, presentToast, cancelWatchdog]);

  return {
    startReauth,
    loading,
    error,
  };
}
