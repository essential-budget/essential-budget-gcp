import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { CreditBalance } from '@my-eb-app/shared';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

const CREDIT_BALANCE_TIMEOUT_MS = 30000;

// ============================================================================
// TYPES
// ============================================================================

interface CreditBalanceContextValue {
  /** Current credit balance, null if not loaded */
  balance: CreditBalance | null;
  /** Loading state */
  isLoading: boolean;
  /** Error message if load failed */
  error: string | null;
  /** Refresh balance from server */
  refresh: () => Promise<void>;
  /** Optimistically decrement credits (call after successful generation) */
  decrementCredits: (amount: number) => void;
  /** Whether user has low balance (warning threshold) */
  isLowBalance: boolean;
  /** Whether credits are expiring soon */
  isExpiringSoon: boolean;
  /** Days until next expiration, null if no credits */
  daysUntilExpiration: number | null;
}

// ============================================================================
// CONTEXT
// ============================================================================

const CreditBalanceContext = createContext<CreditBalanceContextValue | null>(
  null,
);

// ============================================================================
// PROVIDER
// ============================================================================

interface CreditBalanceProviderProps {
  children: ReactNode;
}

export function CreditBalanceProvider({
  children,
}: CreditBalanceProviderProps) {
  const { user } = useAuth();
  const isAuthenticated = !!user;
  const [balance, setBalance] = useState<CreditBalance | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const initialLoadStartedRef = useRef(false);
  const inFlightRefreshRef = useRef<Promise<void> | null>(null);

  /**
   * Fetch balance from API
   */
  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setBalance(null);
      setIsLoading(false);
      initialLoadStartedRef.current = false;
      return;
    }

    if (inFlightRefreshRef.current) {
      return inFlightRefreshRef.current;
    }

    initialLoadStartedRef.current = true;
    setError(null);

    const refreshPromise = (async () => {
      try {
        const response = await fetchWithAuth('/api/credits/balance', {
          timeoutMs: CREDIT_BALANCE_TIMEOUT_MS,
        });

        if (!response.ok) {
          throw new Error('Failed to fetch credit balance');
        }

        const data: CreditBalance = await response.json();
        setBalance(data);
      } catch (err) {
        console.error('Failed to fetch credit balance:', err);
        setError('Failed to load credit balance');
      } finally {
        setIsLoading(false);
      }
    })();

    inFlightRefreshRef.current = refreshPromise;

    try {
      await refreshPromise;
    } finally {
      if (inFlightRefreshRef.current === refreshPromise) {
        inFlightRefreshRef.current = null;
      }
    }
  }, [isAuthenticated]);

  /**
   * Optimistically decrement credits after consumption
   */
  const decrementCredits = useCallback((amount: number) => {
    setBalance((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        total: Math.max(0, prev.total - amount),
      };
    });
  }, []);

  // Defer the initial credits fetch so it does not add to the first-load burst.
  // The feature still works the same way; it just loads in the background once
  // the app has settled instead of competing with route-entry requests.
  useEffect(() => {
    if (!isAuthenticated) {
      refresh();
      return;
    }

    if (initialLoadStartedRef.current) {
      return;
    }

    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const runRefresh = () => {
      if (cancelled || initialLoadStartedRef.current) return;
      void refresh();
    };

    if ('requestIdleCallback' in window) {
      const idleId = window.requestIdleCallback(runRefresh, { timeout: 2500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
        if (timeoutId) clearTimeout(timeoutId);
      };
    }

    timeoutId = setTimeout(runRefresh, 1500);
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [isAuthenticated, refresh]);

  // Subscribe to SSE events for real-time balance updates
  useEffect(() => {
    if (!isAuthenticated) return;

    const handleCreditBalanceChange = (event: {
      eventType: string;
      data?: CreditBalance;
    }) => {
      if (event.eventType === 'credit-balance' && event.data) {
        console.info(
          '[CreditBalance] SSE update received:',
          event.data.total,
          'credits',
        );
        setBalance(event.data);
      }
    };

    const unsubscribe = dataSyncSSE.subscribe(
      'credit-balance',
      handleCreditBalanceChange,
    );

    return () => {
      unsubscribe();
    };
  }, [isAuthenticated]);

  // Refresh balance when tab becomes visible
  // This ensures UI is up-to-date even if SSE events were missed
  useEffect(() => {
    if (!isAuthenticated) return;

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        console.info('[CreditBalance] Tab became visible, refreshing balance');
        refresh();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isAuthenticated, refresh]);

  // Computed values
  const isLowBalance = useMemo(
    () =>
      balance !== null &&
      balance.total > 0 &&
      balance.total <= CREDIT_CONSTANTS.LOW_BALANCE_WARNING,
    [balance],
  );

  const daysUntilExpiration = useMemo(() => {
    if (!balance?.nextExp) return null;
    const expirationDate = new Date(balance.nextExp);
    const now = new Date();
    const diffMs = expirationDate.getTime() - now.getTime();
    return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }, [balance?.nextExp]);

  const isExpiringSoon = useMemo(
    () =>
      daysUntilExpiration !== null &&
      daysUntilExpiration <= CREDIT_CONSTANTS.EXPIRING_SOON_DAYS &&
      daysUntilExpiration > 0,
    [daysUntilExpiration],
  );

  const value: CreditBalanceContextValue = useMemo(
    () => ({
      balance,
      isLoading,
      error,
      refresh,
      decrementCredits,
      isLowBalance,
      isExpiringSoon,
      daysUntilExpiration,
    }),
    [
      balance,
      isLoading,
      error,
      refresh,
      decrementCredits,
      isLowBalance,
      isExpiringSoon,
      daysUntilExpiration,
    ],
  );

  return (
    <CreditBalanceContext.Provider value={value}>
      {children}
    </CreditBalanceContext.Provider>
  );
}

// ============================================================================
// HOOK
// ============================================================================

export function useCreditBalance(): CreditBalanceContextValue {
  const context = useContext(CreditBalanceContext);

  if (!context) {
    throw new Error(
      'useCreditBalance must be used within a CreditBalanceProvider',
    );
  }

  return context;
}
