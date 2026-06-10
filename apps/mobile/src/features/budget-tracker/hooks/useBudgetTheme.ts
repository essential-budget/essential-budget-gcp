/**
 * useBudgetTheme - Hook for loading and applying budget-specific themes
 *
 * This hook watches the currently selected budget and automatically
 * loads and applies its theme when the budget changes.
 */

import { useEffect, useRef, useCallback } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { SanitizedApiError } from '@/services/api/ApiClient';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';

interface UseBudgetThemeResult {
  isLoading: boolean;
  themeId: string | null;
  hasCustomTheme: boolean;
  refreshTheme: () => Promise<void>;
}

/**
 * Hook that automatically loads and applies the theme for the current budget
 *
 * Usage:
 * ```tsx
 * function BudgetLayout() {
 *   const { isLoading, hasCustomTheme } = useBudgetTheme();
 *
 *   if (isLoading) {
 *     return <LoadingSpinner />;
 *   }
 *
 *   return <BudgetContent />;
 * }
 * ```
 */
export function useBudgetTheme(): UseBudgetThemeResult {
  const { selectedBudget } = useApp();
  const { customTheme, applyCustomTheme, clearCustomTheme } = useTheme();

  const themeApiRef = useRef(ThemeApiService.getInstance());
  const loadingRef = useRef(false);
  const currentBudgetIdRef = useRef<string | null>(null);
  const currentThemeIdRef = useRef<string | null>(null);

  const loadTheme = useCallback(
    async (themeId: string): Promise<ThemeData | null> => {
      try {
        const response = await themeApiRef.current.get(themeId);
        return response.theme.data;
      } catch (error) {
        // Handle missing themes gracefully - they may have been deleted
        // The budget's thmId reference is stale but we can still function
        if (error instanceof SanitizedApiError && error.code === 'NOT_FOUND') {
          console.warn(
            `[useBudgetTheme] Theme ${themeId} not found - using default theme. ` +
              `Budget has a stale theme reference that should be cleared.`,
          );
          return null;
        }
        // Log other errors at error level
        console.error('[useBudgetTheme] Failed to load theme:', error);
        return null;
      }
    },
    [],
  );

  const refreshTheme = useCallback(async () => {
    if (!selectedBudget?.thmId) {
      clearCustomTheme();
      return;
    }

    const themeData = await loadTheme(selectedBudget.thmId);
    if (themeData) {
      applyCustomTheme(selectedBudget.thmId, themeData);
    } else {
      clearCustomTheme();
    }
  }, [selectedBudget?.thmId, loadTheme, applyCustomTheme, clearCustomTheme]);

  // Watch for budget changes and theme ID changes, then load/apply theme
  useEffect(() => {
    const budgetId = selectedBudget?.id ?? null;
    const themeId = selectedBudget?.thmId ?? null;

    const budgetChanged = budgetId !== currentBudgetIdRef.current;
    const themeChanged = themeId !== currentThemeIdRef.current;

    // Skip if neither budget nor theme has changed
    if (!budgetChanged && !themeChanged) {
      return;
    }

    currentBudgetIdRef.current = budgetId;
    currentThemeIdRef.current = themeId;

    // If no budget selected or no theme, clear custom theme
    if (!themeId) {
      clearCustomTheme();
      return;
    }

    // If theme is already loaded (same theme ID), skip
    if (customTheme.themeId === themeId) {
      return;
    }

    // Load the theme
    loadingRef.current = true;

    loadTheme(themeId)
      .then((themeData) => {
        if (themeData) {
          applyCustomTheme(themeId, themeData);
        } else {
          clearCustomTheme();
        }
      })
      .finally(() => {
        loadingRef.current = false;
      });
  }, [
    selectedBudget?.id,
    selectedBudget?.thmId,
    customTheme.themeId,
    loadTheme,
    applyCustomTheme,
    clearCustomTheme,
  ]);

  // Listen for theme update events from ThemeApiService (when a theme is edited and saved)
  useEffect(() => {
    const subscription = themeApiRef.current.themeUpdated$.subscribe(
      (updatedThemeId) => {
        // If the updated theme is the currently active theme, refresh it
        if (updatedThemeId && updatedThemeId === customTheme.themeId) {
          refreshTheme();
        }
      },
    );

    return () => subscription.unsubscribe();
  }, [customTheme.themeId, refreshTheme]);

  // Clear theme when component unmounts
  useEffect(() => {
    return () => {
      // Don't clear on unmount - let the theme persist for smoother transitions
      // clearCustomTheme();
    };
  }, []);

  return {
    isLoading: customTheme.isLoading,
    themeId: customTheme.themeId,
    hasCustomTheme: customTheme.themeData !== null,
    refreshTheme,
  };
}
