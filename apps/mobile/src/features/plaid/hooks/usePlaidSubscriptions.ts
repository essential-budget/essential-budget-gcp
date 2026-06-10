import { useState, useCallback, useEffect } from 'react';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type {
  GetSubscriptionsResponse,
  RecurringStream,
} from '@my-eb-app/shared/schemas/plaid';

interface UsePlaidSubscriptionsReturn {
  /** List of detected subscriptions/recurring charges */
  subscriptions: RecurringStream[];
  /** Whether subscriptions are being fetched */
  loading: boolean;
  /** Error from fetching subscriptions */
  error: Error | null;
  /** Whether a refresh is in progress */
  refreshing: boolean;
  /** When the data was last updated */
  lastUpdated: Date | null;
  /** Whether the data is stale (older than 24 hours) */
  hasStaleData: boolean;
  /** Refreshes subscriptions from Plaid API */
  refresh: () => Promise<void>;
}

/**
 * Hook for fetching and managing detected subscriptions from Plaid.
 *
 * Usage:
 * ```tsx
 * const {
 *   subscriptions,
 *   loading,
 *   error,
 *   refreshing,
 *   lastUpdated,
 *   hasStaleData,
 *   refresh
 * } = usePlaidSubscriptions();
 *
 * if (loading) return <Spinner />;
 * if (subscriptions.length === 0) return <EmptyState />;
 *
 * return subscriptions.map(sub => (
 *   <SubscriptionCard key={sub.id} subscription={sub} />
 * ));
 * ```
 */
/**
 * @param enabled - When false, skips the initial fetch and returns empty results.
 */
export function usePlaidSubscriptions(
  enabled = true,
): UsePlaidSubscriptionsReturn {
  const [subscriptions, setSubscriptions] = useState<RecurringStream[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [hasStaleData, setHasStaleData] = useState(false);

  const fetchSubscriptions = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/plaid/recurring', {
        method: 'GET',
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));

        if (response.status === 403) {
          // Not premium - return empty list
          setSubscriptions([]);
          setHasStaleData(false);
          return;
        }

        throw new Error(errorData.message || 'Failed to fetch subscriptions');
      }

      const data: GetSubscriptionsResponse = await response.json();
      setSubscriptions(data.subscriptions);
      setLastUpdated(data.lastUpdated ? new Date(data.lastUpdated) : null);
      setHasStaleData(data.hasStaleData);
    } catch (err) {
      const fetchError =
        err instanceof Error ? err : new Error('Unknown error');
      setError(fetchError);
    } finally {
      setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);

    try {
      const response = await fetchWithAuth('/api/plaid/recurring/refresh', {
        method: 'POST',
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to refresh subscriptions');
      }

      const data: GetSubscriptionsResponse = await response.json();
      setSubscriptions(data.subscriptions);
      setLastUpdated(data.lastUpdated ? new Date(data.lastUpdated) : null);
      setHasStaleData(data.hasStaleData);
    } catch (err) {
      const refreshError =
        err instanceof Error ? err : new Error('Unknown error');
      setError(refreshError);
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Fetch on mount only when enabled
  useEffect(() => {
    if (enabled) {
      fetchSubscriptions();
    }
  }, [fetchSubscriptions, enabled]);

  return {
    subscriptions,
    loading,
    error,
    refreshing,
    lastUpdated,
    hasStaleData,
    refresh,
  };
}
