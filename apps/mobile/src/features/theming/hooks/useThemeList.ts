/**
 * useThemeList - Hook for loading and managing theme lists
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type { ThemeListItem } from '@my-eb-app/shared/schemas/budget-tracker';

type ThemeSegment = 'my' | 'templates' | 'community';

interface UseThemeListOptions {
  segment: ThemeSegment;
  search?: string;
  sortBy?: 'popular' | 'copies' | 'likes' | 'recent';
}

interface UseThemeListResult {
  themes: ThemeListItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  toggleLike: (themeId: string) => Promise<void>;
}

export function useThemeList(options: UseThemeListOptions): UseThemeListResult {
  const { segment, search, sortBy = 'popular' } = options;
  const [themes, setThemes] = useState<ThemeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const themeApiRef = useRef(ThemeApiService.getInstance());

  const fetchThemes = useCallback(
    async (_forceRefresh = false) => {
      try {
        setLoading(true);
        setError(null);

        const themeApi = themeApiRef.current;
        let result: ThemeListItem[];

        switch (segment) {
          case 'my': {
            const response = await themeApi.list();
            result = response.themes;
            break;
          }
          case 'templates': {
            const response = await themeApi.templates();
            result = response.templates;
            break;
          }
          case 'community': {
            const response = await themeApi.community({ search, sortBy });
            result = response.themes;
            break;
          }
          default:
            result = [];
        }

        setThemes(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch themes');
        setThemes([]);
      } finally {
        setLoading(false);
      }
    },
    [segment, search, sortBy],
  );

  const toggleLike = useCallback(async (themeId: string) => {
    try {
      const response = await themeApiRef.current.toggleLike(themeId);

      // Optimistically update local state
      setThemes((prev) =>
        prev.map((theme) =>
          theme.id === themeId
            ? {
                ...theme,
                likeCnt: response.likeCount,
              }
            : theme,
        ),
      );
    } catch (err) {
      console.error('Error toggling like:', err);
    }
  }, []);

  useEffect(() => {
    fetchThemes();
  }, [fetchThemes]);

  return {
    themes,
    loading,
    error,
    refresh: () => fetchThemes(true),
    toggleLike,
  };
}
