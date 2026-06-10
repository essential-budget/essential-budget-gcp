/**
 * useIconSetList - Hook for loading and managing icon set lists
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type IconSetSegment = 'my' | 'community';

interface UseIconSetListOptions {
  segment?: IconSetSegment;
  search?: string;
  sortBy?: 'popular' | 'likes' | 'recent' | 'downloads';
}

interface UseIconSetListResult {
  iconSets: IconSetListItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  like: (iconSetId: string) => Promise<void>;
}

export function useIconSetList(
  options: UseIconSetListOptions = {},
): UseIconSetListResult {
  const { segment = 'my', search, sortBy = 'popular' } = options;
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const iconSetApiRef = useRef(IconSetApiService.getInstance());

  const fetchIconSets = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const iconSetApi = iconSetApiRef.current;
      let result: IconSetListItem[];

      switch (segment) {
        case 'my': {
          const response = await iconSetApi.list();
          result = response.iconSets;
          break;
        }
        case 'community': {
          const response = await iconSetApi.community({ search, sortBy });
          result = response.iconSets;
          break;
        }
        default:
          result = [];
      }

      setIconSets(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to fetch icon sets',
      );
      setIconSets([]);
    } finally {
      setLoading(false);
    }
  }, [segment, search, sortBy]);

  const like = useCallback(async (iconSetId: string) => {
    try {
      await iconSetApiRef.current.like(iconSetId);

      setIconSets((prev) =>
        prev.map((set) =>
          set.id === iconSetId
            ? {
                ...set,
                likeCnt: (set.likeCnt ?? 0) + 1,
                isLiked: true,
              }
            : set,
        ),
      );
    } catch (err) {
      console.error('Error liking icon set:', err);
    }
  }, []);

  useEffect(() => {
    fetchIconSets();
  }, [fetchIconSets]);

  return {
    iconSets,
    loading,
    error,
    refresh: fetchIconSets,
    like,
  };
}
