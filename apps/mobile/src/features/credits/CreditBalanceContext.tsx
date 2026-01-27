import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { useAuth } from '@/core/features/user-account/contexts/AuthContext';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { CreditBalance } from '@my-eb-app/shared';
import { CREDIT_CONSTANTS } from '@my-eb-app/shared';
import { dataSyncSSE } from '@/services/DataSyncSSEService';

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

const CreditBalanceContext = createContext<CreditBalanceContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

interface CreditBalanceProviderProps {
  children: ReactNode;
}

export function CreditBalanceProvider({ children }: CreditBalanceProviderProps) {
  const { user } = useAuth();
  const isAuthenticated = !!user;
  const [balance, setBalance] = useState<CreditBalance | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * Fetch balance from API
   */
  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setBalance(null);
      setIsLoading(false);
      return;
    }

    setError(null);

    try {
      const response = await fetchWithAuth('/api/credits/balance');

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

  // Fetch on mount and when auth changes
  useEffect(() => {
    refresh();
  }, [refresh]);

  // Subscribe to SSE events for real-time balance updates
  useEffect(() => {
    if (!isAuthenticated) return;

    const handleCreditBalanceChange = (event: { eventType: string; data?: CreditBalance }) => {
      if (event.eventType === 'credit-balance' && event.data) {
        console.info('[CreditBalance] SSE update received:', event.data.total, 'credits');
        setBalance(event.data);
      }
    };

    const unsubscribe = dataSyncSSE.subscribe('credit-balance', handleCreditBalanceChange);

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
    () => balance !== null && balance.total > 0 && balance.total <= CREDIT_CONSTANTS.LOW_BALANCE_WARNING,
    [balance]
  );

  const daysUntilExpiration = useMemo(() => {
    if (!balance?.nextExp) return null;
    const expirationDate = new Date(balance.nextExp);
    const now = new Date();
    const diffMs = expirationDate.getTime() - now.getTime();
    return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  }, [balance?.nextExp]);

  const isExpiringSoon = useMemo(
    () => daysUntilExpiration !== null && daysUntilExpiration <= CREDIT_CONSTANTS.EXPIRING_SOON_DAYS && daysUntilExpiration > 0,
    [daysUntilExpiration]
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
    [balance, isLoading, error, refresh, decrementCredits, isLowBalance, isExpiringSoon, daysUntilExpiration]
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
    throw new Error('useCreditBalance must be used within a CreditBalanceProvider');
  }

  return context;
}
