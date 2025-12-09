/**
 * useIconSetList - Hook for loading and managing icon set lists
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type IconSetSegment = 'my' | 'community';

interface UseIconSetListOptions {
  segment?: IconSetSegment;
  includeDiscovered?: boolean;
  search?: string;
  sort?: 'popular' | 'copies' | 'likes' | 'recent';
}

interface UseIconSetListResult {
  iconSets: IconSetListItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  toggleLike: (iconSetId: string) => Promise<void>;
  discover: (iconSetId: string) => Promise<boolean>;
}

export function useIconSetList(options: UseIconSetListOptions = {}): UseIconSetListResult {
  const { segment = 'my', includeDiscovered = false, search, sort = 'popular' } = options;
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
          const response = includeDiscovered
            ? await iconSetApi.listWithDiscovered()
            : await iconSetApi.list();
          result = response.iconSets;
          break;
        }
        case 'community': {
          const response = await iconSetApi.community({ search, sort });
          result = response.iconSets;
          break;
        }
        default:
          result = [];
      }

      setIconSets(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch icon sets');
      setIconSets([]);
    } finally {
      setLoading(false);
    }
  }, [segment, includeDiscovered, search, sort]);

  const toggleLike = useCallback(async (iconSetId: string) => {
    try {
      const response = await iconSetApiRef.current.toggleLike(iconSetId);

      setIconSets((prev) =>
        prev.map((set) =>
          set.id === iconSetId
            ? {
                ...set,
                likeCnt: response.likeCount,
              }
            : set,
        ),
      );
    } catch (err) {
      console.error('Error toggling like:', err);
    }
  }, []);

  const discover = useCallback(async (iconSetId: string): Promise<boolean> => {
    try {
      const response = await iconSetApiRef.current.discover(iconSetId);
      return response.discovered;
    } catch (err) {
      console.error('Error discovering icon set:', err);
      return false;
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
    toggleLike,
    discover,
  };
}
