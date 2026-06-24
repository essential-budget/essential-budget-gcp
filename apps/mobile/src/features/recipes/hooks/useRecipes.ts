/**
 * Recipes state hook (shopping-list + recipes plan, sections 11, 11.1). The
 * recipe analog of `useShoppingLists`.
 *
 * Renders from the store's reconciled `recipes$` (so optimistic create / delete
 * / rename / archive show instantly and survive refetches, D15), loads + reloads
 * via the service (which hydrates through the reconciler, never a raw setter),
 * and keeps the view live: a `recipe` SSE event for this budget debounce-
 * refetches. It fetches active AND archived in one shot so the page can filter
 * client-side. Every mutation goes through `useApiRequest` passing `(opts)` with
 * `awaitSSEConfirmation`; rename / archive reuse the same `updateRecipe` path.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Recipe,
  CreateRecipe,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { recipeApiService } from '../services/RecipeApiService';

/** SSE bursts (a wave of collaborator edits) coalesce into one refetch. */
export const RECIPES_REFETCH_DEBOUNCE_MS = 250;

export function useRecipes(budgetId: string) {
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { request, requestOrThrow } = useApiRequest();

  // Render from the reconciled store state.
  useEffect(() => {
    const sub = recipeApiService.recipes$.subscribe(setRecipes);
    return () => sub.unsubscribe();
  }, []);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      // Fetch active + archived; the page filters by the Active/Archived segment.
      await recipeApiService.getRecipes(budgetId, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load recipes');
    } finally {
      setIsLoading(false);
    }
  }, [budgetId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live updates: refetch on any recipe SSE event for this budget (or an SSE
  // reconnect, signalled as null). Debounced; reconciled in the store.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const sub = recipeApiService.recipesChanged$.subscribe((changed) => {
      if (changed !== null && changed !== budgetId) return;
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
      refetchTimer.current = setTimeout(() => {
        refetchTimer.current = null;
        void recipeApiService.getRecipes(budgetId, true).catch(() => {
          // Reconnect / focus healing is the backstop.
        });
      }, RECIPES_REFETCH_DEBOUNCE_MS);
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, [budgetId]);

  const createRecipe = useCallback(
    (input: CreateRecipe) =>
      requestOrThrow(
        (opts) => recipeApiService.createRecipe(budgetId, input, opts),
        {
          context: 'create recipe',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const deleteRecipe = useCallback(
    (recipeId: string) =>
      request(
        (opts) => recipeApiService.deleteRecipe(budgetId, recipeId, opts),
        {
          context: 'delete recipe',
          awaitSSEConfirmation: true,
          successMessage: 'Recipe deleted',
        },
      ),
    [budgetId, request],
  );

  // Import from a URL: free, server-side JSON-LD parse (D10). `requestOrThrow`
  // so the sheet's onSave surfaces the server's friendly error (no recipe found,
  // bad URL, rate limited) via StandardModalLayout and keeps the sheet open.
  const importRecipe = useCallback(
    (url: string) =>
      requestOrThrow(
        (opts) => recipeApiService.importFromUrl(budgetId, url, opts),
        {
          context: 'import recipe',
          awaitSSEConfirmation: true,
          successMessage: 'Recipe imported',
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  // Scan a recipe from a photo / PDF: PREMIUM, server-side AI parse (D4/D7).
  // `requestOrThrow` so the capture flow's caller surfaces the server's friendly
  // error (no recipe found = 422, premium required = 403, rate / AI-budget
  // limit = 429) via a toast and the page can route a premium 403 to the upgrade
  // modal. The source is a base64 image OR a small PDF (one is required).
  const scanRecipe = useCallback(
    (source: { imageBase64?: string; pdfBase64?: string }) =>
      requestOrThrow(
        (opts) => recipeApiService.scanRecipe(budgetId, source, opts),
        {
          context: 'scan recipe',
          awaitSSEConfirmation: true,
          successMessage: 'Recipe scanned',
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const renameRecipe = useCallback(
    (recipeId: string, title: string, ver?: number) =>
      requestOrThrow(
        (opts) =>
          recipeApiService.updateRecipe(
            budgetId,
            recipeId,
            { title, ver },
            opts,
          ),
        {
          context: 'rename recipe',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const archiveRecipe = useCallback(
    (recipeId: string, archived: boolean, ver?: number) =>
      request(
        (opts) =>
          recipeApiService.updateRecipe(
            budgetId,
            recipeId,
            { arch: archived, ver },
            opts,
          ),
        {
          context: archived ? 'archive recipe' : 'restore recipe',
          awaitSSEConfirmation: true,
          successMessage: archived ? 'Recipe archived' : 'Recipe restored',
        },
      ),
    [budgetId, request],
  );

  return {
    recipes,
    isLoading,
    error,
    reload: load,
    createRecipe,
    deleteRecipe,
    renameRecipe,
    archiveRecipe,
    importRecipe,
    scanRecipe,
  };
}
