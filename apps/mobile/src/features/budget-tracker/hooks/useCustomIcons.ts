import { useState, useEffect, useCallback, useRef } from 'react';
import type { CustomIcon, CreateCustomIcon } from '@my-eb-app/shared';
import {
  getCustomIcons,
  createCustomIcon,
  deleteCustomIcon,
  getIconLimitInfo,
  type IconLimitInfo,
  IconLimitReachedError,
} from '@/api/custom-icons.api';
import { ApiService } from '@/services/api/ApiService';

interface UseCustomIconsResult {
  /** List of custom icons for the budget */
  icons: CustomIcon[];
  /** Whether icons are being loaded */
  loading: boolean;
  /** Error message if loading failed */
  error: string | null;
  /** Icon limit information */
  limitInfo: IconLimitInfo | null;
  /** Refresh the icons list */
  refresh: () => Promise<void>;
  /** Add a new custom icon */
  addIcon: (icon: CreateCustomIcon) => Promise<CustomIcon>;
  /** Remove a custom icon */
  removeIcon: (iconId: string) => Promise<void>;
  /** Check if user can add more icons */
  canAddMore: boolean;
}

/**
 * Hook for managing custom icons for a budget
 */
export function useCustomIcons(budgetId: string | undefined): UseCustomIconsResult {
  const [icons, setIcons] = useState<CustomIcon[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limitInfo, setLimitInfo] = useState<IconLimitInfo | null>(null);

  const refresh = useCallback(async () => {
    if (!budgetId) {
      setIcons([]);
      setLimitInfo(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const [iconsData, limitData] = await Promise.all([
        getCustomIcons(budgetId),
        getIconLimitInfo(budgetId),
      ]);
      setIcons(iconsData);
      setLimitInfo(limitData);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load custom icons';
      setError(message);
      console.error('[useCustomIcons] Error loading icons:', err);
    } finally {
      setLoading(false);
    }
  }, [budgetId]);

  // Load icons when budgetId changes
  useEffect(() => {
    refresh();
  }, [refresh]);

  // Track if initial load is done to avoid double refresh
  const isInitialLoadDone = useRef(false);

  // Subscribe to SSE refresh trigger for real-time updates
  useEffect(() => {
    const apiService = ApiService.getInstance();
    const subscription = apiService.customIconRefreshTrigger$.subscribe(
      (count) => {
        // Skip initial subscription value (0) and only refresh on changes
        if (count > 0 && isInitialLoadDone.current) {
          console.log('[useCustomIcons] SSE refresh triggered, count:', count);
          refresh();
        }
      },
    );

    // Mark initial load as done after first render
    isInitialLoadDone.current = true;

    return () => subscription.unsubscribe();
  }, [refresh]);

  const addIcon = useCallback(
    async (icon: CreateCustomIcon): Promise<CustomIcon> => {
      if (!budgetId) {
        throw new Error('Budget ID is required');
      }

      try {
        const newIcon = await createCustomIcon(budgetId, icon);

        // Update local state
        setIcons((prev) => [...prev, newIcon]);

        // Update limit info
        if (limitInfo) {
          setLimitInfo({
            ...limitInfo,
            current: limitInfo.current + 1,
            remaining: limitInfo.remaining - 1,
          });
        }

        return newIcon;
      } catch (err) {
        if (err instanceof IconLimitReachedError) {
          // Update limit info to reflect the limit
          setLimitInfo({
            current: err.current,
            limit: err.limit,
            remaining: 0,
            isPremium: err.isPremium,
          });
        }
        throw err;
      }
    },
    [budgetId, limitInfo],
  );

  const removeIcon = useCallback(
    async (iconId: string): Promise<void> => {
      if (!budgetId) {
        throw new Error('Budget ID is required');
      }

      await deleteCustomIcon(budgetId, iconId);

      // Update local state
      setIcons((prev) => prev.filter((icon) => icon.id !== iconId));

      // Update limit info
      if (limitInfo) {
        setLimitInfo({
          ...limitInfo,
          current: limitInfo.current - 1,
          remaining: limitInfo.remaining + 1,
        });
      }
    },
    [budgetId, limitInfo],
  );

  const canAddMore = limitInfo ? limitInfo.remaining > 0 : true;

  return {
    icons,
    loading,
    error,
    limitInfo,
    refresh,
    addIcon,
    removeIcon,
    canAddMore,
  };
}

export default useCustomIcons;
