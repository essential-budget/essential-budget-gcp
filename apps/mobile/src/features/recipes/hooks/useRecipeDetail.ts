/**
 * Open-recipe detail state hook (shopping-list + recipes plan, sections 7.3, 11,
 * 11.1). The recipe analog of `useShoppingListDetail`.
 *
 * Renders the recipe header + priced ingredients + "cost to make" from the
 * store's reconciled `detail$`. A save updates the header and replaces the
 * ingredients (HTTP-authoritative, D15), then a debounced refetch re-prices the
 * cost in the viewer's context (the SSE payload carries no price, D8); the same
 * refetch fires on every `recipe` SSE event for this recipe. The header rename
 * is optimistic via the list ops; ingredient + cost changes reconcile on the
 * refetch. Mutations pass `(opts)` with `awaitSSEConfirmation`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  RecipeDetail,
  UpdateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { recipeApiService } from '../services/RecipeApiService';

export const RECIPE_DETAIL_REFETCH_DEBOUNCE_MS = 250;

export function useRecipeDetail(budgetId: string, recipeId: string) {
  const [detail, setDetail] = useState<RecipeDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { request, requestOrThrow } = useApiRequest();

  // Tell the store which recipe is open (clears the prior recipe's detail).
  useEffect(() => {
    recipeApiService.openRecipe(recipeId);
  }, [recipeId]);

  // Render from the reconciled store state, ignoring a stray emit for another
  // recipe mid-navigation.
  useEffect(() => {
    const sub = recipeApiService.detail$.subscribe((d) => {
      if (d && d.recipe.id !== recipeId) return;
      setDetail(d);
    });
    return () => sub.unsubscribe();
  }, [recipeId]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      await recipeApiService.getDetail(budgetId, recipeId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load recipe');
    } finally {
      setIsLoading(false);
    }
  }, [budgetId, recipeId]);

  useEffect(() => {
    void load();
  }, [load]);

  // One debounced refetch path, shared by SSE events and post-save re-pricing.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => {
      refetchTimer.current = null;
      void recipeApiService.getDetail(budgetId, recipeId).catch(() => {
        // Reconnect / focus healing is the backstop.
      });
    }, RECIPE_DETAIL_REFETCH_DEBOUNCE_MS);
  }, [budgetId, recipeId]);

  useEffect(() => {
    const sub = recipeApiService.detailChanged$.subscribe((sig) => {
      if (sig !== null && sig.recipeId !== recipeId) return;
      scheduleRefetch();
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, [recipeId, scheduleRefetch]);

  /**
   * Save the editor: update the header (optimistic rename + servings/instructions)
   * carrying the loaded `ver` for optimistic concurrency, then replace the
   * ingredients wholesale, then refetch the recomputed cost. Throws on failure so
   * the editor's StandardModalLayout surfaces it; a version conflict refetches.
   * If the header commits but the ingredients PUT then fails, the header change
   * stays applied (it committed over HTTP, D15) and the refetch reconciles; the
   * editor still reports the error so the user can retry the ingredients.
   */
  const saveRecipe = useCallback(
    (
      header: UpdateRecipe,
      ingredients: RecipeIngredientInput[],
      ver?: number,
    ) =>
      requestOrThrow(
        async (opts) => {
          await recipeApiService.updateRecipe(
            budgetId,
            recipeId,
            { ...header, ver },
            opts,
          );
          await recipeApiService.replaceIngredients(
            budgetId,
            recipeId,
            ingredients,
            opts,
          );
        },
        {
          context: 'save recipe',
          awaitSSEConfirmation: true,
          showErrorToast: false,
          onSuccess: scheduleRefetch,
          onVersionConflict: () => scheduleRefetch(),
        },
      ),
    [budgetId, recipeId, requestOrThrow, scheduleRefetch],
  );

  const deleteRecipe = useCallback(
    () =>
      request(
        (opts) => recipeApiService.deleteRecipe(budgetId, recipeId, opts),
        {
          context: 'delete recipe',
          awaitSSEConfirmation: true,
          successMessage: 'Recipe deleted',
        },
      ),
    [budgetId, recipeId, request],
  );

  /**
   * Photo mutations (recipe photos plan, P.7).
   *
   * All three await SSE confirmation. The backend publishes the existing
   * `recipe` event for photo writes, so the confirmation resolves instead of
   * timing out, and a collaborator's gallery updates live without new plumbing.
   *
   * None is optimistic. Upload cannot be: the photo does not exist until the
   * server has processed and moderated it, and showing a thumbnail that
   * moderation then withdraws is worse than showing a spinner. Delete and
   * set-primary follow it so the gallery has one consistent behaviour rather
   * than two, and each is a single fast call.
   */
  const uploadPhoto = useCallback(
    (imageBase64: string, mimeType: string) =>
      request(
        (opts) =>
          recipeApiService.uploadImage(
            budgetId,
            recipeId,
            imageBase64,
            mimeType,
            opts,
          ),
        {
          context: 'add recipe photo',
          awaitSSEConfirmation: true,
        },
      ),
    [budgetId, recipeId, request],
  );

  const deletePhoto = useCallback(
    (imageId: string) =>
      request(
        (opts) =>
          recipeApiService.deleteImage(budgetId, recipeId, imageId, opts),
        {
          context: 'delete recipe photo',
          successMessage: 'Photo deleted',
          awaitSSEConfirmation: true,
        },
      ),
    [budgetId, recipeId, request],
  );

  const setPrimaryPhoto = useCallback(
    (imageId: string) =>
      request(
        (opts) =>
          recipeApiService.setPrimaryImage(budgetId, recipeId, imageId, opts),
        {
          context: 'set primary recipe photo',
          awaitSSEConfirmation: true,
        },
      ),
    [budgetId, recipeId, request],
  );

  return {
    detail,
    images: detail?.images ?? [],
    isLoading,
    error,
    reload: load,
    saveRecipe,
    deleteRecipe,
    uploadPhoto,
    deletePhoto,
    setPrimaryPhoto,
  };
}
