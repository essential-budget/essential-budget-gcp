/**
 * usePublishedIconSets - Hook for browsing published/community icon sets
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

interface UsePublishedIconSetsOptions {
  search?: string;
  sort?: 'popular' | 'copies' | 'likes' | 'recent';
  limit?: number;
}

interface UsePublishedIconSetsResult {
  iconSets: IconSetListItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  hasMore: boolean;
  discover: (iconSetId: string) => Promise<boolean>;
}

const DEFAULT_LIMIT = 20;

export function usePublishedIconSets(
  options: UsePublishedIconSetsOptions = {},
): UsePublishedIconSetsResult {
  const { search, sort = 'popular', limit = DEFAULT_LIMIT } = options;
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);

  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  const fetchIconSets = useCallback(
    async (reset = false) => {
      try {
        setLoading(true);
        setError(null);

        const currentOffset = reset ? 0 : offset;

        const response = await iconSetApiRef.current.community({
          search,
          sort,
          limit,
          offset: currentOffset,
        });

        if (reset) {
          setIconSets(response.iconSets);
          setOffset(response.iconSets.length);
        } else {
          setIconSets((prev) => [...prev, ...response.iconSets]);
          setOffset((prev) => prev + response.iconSets.length);
        }

        setHasMore(response.iconSets.length === limit);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch icon sets');
        if (offset === 0) {
          setIconSets([]);
        }
      } finally {
        setLoading(false);
      }
    },
    [search, sort, limit, offset],
  );

  const refresh = useCallback(async () => {
    setOffset(0);
    await fetchIconSets(true);
  }, [fetchIconSets]);

  const loadMore = useCallback(async () => {
    if (!hasMore || loading) return;
    await fetchIconSets(false);
  }, [hasMore, loading, fetchIconSets]);

  const discover = useCallback(async (iconSetId: string): Promise<boolean> => {
    try {
      const response = await iconSetApiRef.current.discover(iconSetId);
      return response.discovered;
    } catch (err) {
      console.error('Error discovering icon set:', err);
      return false;
    }
  }, []);

  // Reset and fetch when search/sort changes
  useEffect(() => {
    setOffset(0);
    setHasMore(true);
    fetchIconSets(true);
  }, [search, sort]);

  return {
    iconSets,
    loading,
    error,
    refresh,
    loadMore,
    hasMore,
    discover,
  };
}
