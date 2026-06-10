/**
 * useAIQuota - Hook for tracking AI credit quota
 *
 * Provides current AI quota state and methods to refresh it.
 * Automatically updates via SSE events when quota changes.
 */

import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';

// Minimum cost for AI operations (icon generation costs 2 cents)
const MIN_ICON_COST_CENTS = 2;

export interface AIQuota {
  percentUsed: number;
  usedCents: number;
  limitCents: number;
  remainingCents: number;
}

interface UseAIQuotaResult {
  quota: AIQuota | null;
  loading: boolean;
  /** True if user has enough credits for at least one icon generation (2 cents) */
  hasCredits: boolean;
  refresh: () => Promise<void>;
}

export function useAIQuota(): UseAIQuotaResult {
  const [quota, setQuota] = useState<AIQuota | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchQuota = useCallback(async () => {
    try {
      const apiClient = ApiClient.getInstance();
      const response = await apiClient.request<AIQuota>(
        'GET',
        '/api/generate/quota',
      );
      setQuota(response);
    } catch (error) {
      console.debug('[useAIQuota] Failed to fetch AI quota:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch quota on mount
  useEffect(() => {
    fetchQuota();
  }, [fetchQuota]);

  // Subscribe to AI quota refresh events (triggered after icon generation via SSE)
  useEffect(() => {
    const subscription =
      EntityStateStore.getInstance().aiQuotaRefresh$.subscribe(() => {
        fetchQuota();
      });

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchQuota]);

  // User has enough credits if remaining >= minimum icon cost (2 cents)
  // If quota hasn't loaded yet, assume they have credits to avoid blocking UI
  const hasCredits =
    quota === null || quota.remainingCents >= MIN_ICON_COST_CENTS;

  return {
    quota,
    loading,
    hasCredits,
    refresh: fetchQuota,
  };
}
