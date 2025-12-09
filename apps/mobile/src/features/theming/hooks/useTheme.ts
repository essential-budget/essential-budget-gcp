/**
 * useTheme - Hook for loading and managing a single theme
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type {
  Theme,
  ThemeData,
  UpdateTheme,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface UseThemeResult {
  theme: Theme | null;
  loading: boolean;
  error: string | null;
  isDirty: boolean;
  save: () => Promise<void>;
  refresh: () => Promise<void>;
  updateName: (name: string) => void;
  updateDescription: (description: string) => void;
  updateIconSetId: (iconSetId: string | null) => void;
  updateData: (data: ThemeData) => void;
}

export function useTheme(themeId: string | null): UseThemeResult {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // Pending updates
  const [pendingUpdates, setPendingUpdates] = useState<UpdateTheme>({});

  const themeApiRef = useRef(ThemeApiService.getInstance());
  const originalThemeRef = useRef<Theme | null>(null);

  const fetchTheme = useCallback(async () => {
    if (!themeId) {
      setTheme(null);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const response = await themeApiRef.current.get(themeId);
      setTheme(response.theme);
      originalThemeRef.current = response.theme;
      setPendingUpdates({});
      setIsDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch theme');
      setTheme(null);
    } finally {
      setLoading(false);
    }
  }, [themeId]);

  const save = useCallback(async () => {
    if (!themeId || Object.keys(pendingUpdates).length === 0) return;

    try {
      await themeApiRef.current.update(themeId, pendingUpdates);
      await fetchTheme();
    } catch (err) {
      console.error('Error saving theme:', err);
      throw err;
    }
  }, [themeId, pendingUpdates, fetchTheme]);

  const updateName = useCallback((name: string) => {
    setPendingUpdates((prev) => ({ ...prev, nm: name }));
    setIsDirty(true);
  }, []);

  const updateDescription = useCallback((description: string) => {
    setPendingUpdates((prev) => ({ ...prev, desc: description }));
    setIsDirty(true);
  }, []);

  const updateIconSetId = useCallback((iconSetId: string | null) => {
    setPendingUpdates((prev) => ({ ...prev, icnSetId: iconSetId }));
    setIsDirty(true);
  }, []);

  const updateData = useCallback((data: ThemeData) => {
    setPendingUpdates((prev) => ({ ...prev, data }));
    setIsDirty(true);
  }, []);

  useEffect(() => {
    fetchTheme();
  }, [fetchTheme]);

  // Merge theme with pending updates for display
  const mergedTheme = theme
    ? {
        ...theme,
        nm: pendingUpdates.nm ?? theme.nm,
        desc: pendingUpdates.desc ?? theme.desc,
        icnSetId: pendingUpdates.icnSetId !== undefined ? pendingUpdates.icnSetId : theme.icnSetId,
        data: pendingUpdates.data ?? theme.data,
      }
    : null;

  return {
    theme: mergedTheme,
    loading,
    error,
    isDirty,
    save,
    refresh: fetchTheme,
    updateName,
    updateDescription,
    updateIconSetId,
    updateData,
  };
}
