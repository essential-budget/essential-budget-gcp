/**
 * Publishing actions hook (shopping-list + recipes plan, sections 8, 11). Wraps
 * `PublishingApiService` in the canonical `useApiRequest` path so publish /
 * unpublish get consistent error toasts, and exposes a share/copy-link helper for
 * a published artifact's public URL.
 *
 * Publishing is not a budget SSE mutation (it freezes a snapshot, it does not
 * change a list/recipe), so calls pass `sseRequiresBudget: false` and do NOT
 * await an SSE echo - there is no entity event to wait for (mirrors how
 * theme/icon-set publishing opts out of budget SSE). Publish uses `requestOrThrow`
 * so the PublishSheet's `onSave` surfaces a server error and stays open; unpublish
 * uses `request` with a success toast (it is a fire-and-confirm action).
 */

import { useCallback } from 'react';
import type {
  ImportResult,
  PublishHeadline,
  PublishedItemSet,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { publishingApiService } from '../services/PublishingApiService';
import { publicUrlForSlug, sharePublicLink } from '../publicLink';

export function usePublishing(budgetId: string) {
  const { request, requestOrThrow } = useApiRequest();
  const { presentSuccess, presentError } = useAppToast();

  const publishList = useCallback(
    (listId: string, opts: PublishHeadline = {}) =>
      requestOrThrow(
        (apiOpts) =>
          publishingApiService.publishList(budgetId, listId, opts, apiOpts),
        {
          context: 'publish list',
          sseRequiresBudget: false,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const publishRecipe = useCallback(
    (recipeId: string, opts: PublishHeadline = {}) =>
      requestOrThrow(
        (apiOpts) =>
          publishingApiService.publishRecipe(budgetId, recipeId, opts, apiOpts),
        {
          context: 'publish recipe',
          sseRequiresBudget: false,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const unpublish = useCallback(
    (publishedId: string) =>
      request(
        (apiOpts) =>
          publishingApiService.unpublish(budgetId, publishedId, apiOpts),
        {
          context: 'unpublish',
          sseRequiresBudget: false,
          successMessage: 'Unpublished',
        },
      ),
    [budgetId, request],
  );

  /**
   * Clone/import a published snapshot (by slug) into a chosen target budget (the
   * CONSUMER side; plan section 8, D8). The target budget is an explicit argument
   * (not the hook's `budgetId`) because the public PublishedView page has no
   * budget context until the viewer picks one. Uses `requestOrThrow` so the
   * ImportSheet surfaces a server error and stays open; the import is not a budget
   * SSE mutation of any list/recipe the stores already hold (it CREATES a new one,
   * which the destination page loads fresh), so `sseRequiresBudget: false`.
   * Returns the new entity's kind + id so the caller can navigate to it.
   */
  const importSnapshot = useCallback(
    (targetBudgetId: string, slug: string): Promise<ImportResult> =>
      requestOrThrow(
        (apiOpts) =>
          publishingApiService.importSnapshot(targetBudgetId, slug, apiOpts),
        {
          context: 'import published content',
          sseRequiresBudget: false,
          showErrorToast: false,
        },
      ),
    [requestOrThrow],
  );

  /**
   * Share a published artifact's public link via the OS share sheet, falling back
   * to copying it to the clipboard. Surfaces a "Link copied" toast on the
   * copy path; a user-cancelled share is silent.
   */
  const sharePublished = useCallback(
    async (published: Pick<PublishedItemSet, 'slug' | 'title'>) => {
      const result = await sharePublicLink(published.title, published.slug);
      if (result === 'copied') {
        presentSuccess('Link copied');
      } else if (result === 'failed') {
        presentError('Could not share the link', 'share link');
      }
    },
    [presentSuccess, presentError],
  );

  return {
    publishList,
    publishRecipe,
    unpublish,
    importSnapshot,
    sharePublished,
    publicUrlForSlug,
  };
}
