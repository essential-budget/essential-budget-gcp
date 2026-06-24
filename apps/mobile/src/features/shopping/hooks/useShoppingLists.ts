/**
 * Shopping lists state hook (shopping-list + recipes plan, sections 11, 11.1).
 *
 * Renders from the store's reconciled `lists$` (so optimistic create/delete/
 * rename/archive/reorder show instantly and survive refetches, D15), loads +
 * reloads via the service (which hydrates through the reconciler, never a raw
 * setter), and keeps the view live: a `shopping-list` / `shopping-list-item`
 * SSE event for this budget debounce-refetches the lists. It fetches active AND
 * archived in one shot so the page can filter client-side. Every mutation goes
 * through `useApiRequest` passing `(opts)` with `awaitSSEConfirmation`; rename /
 * archive / reorder all reuse the same `updateList` path (no new mutation code).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ShoppingList,
  CreateShoppingList,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { shoppingListApiService } from '../services/ShoppingListApiService';

/** SSE bursts (a wave of collaborator edits) coalesce into one refetch. */
export const LISTS_REFETCH_DEBOUNCE_MS = 250;

export function useShoppingLists(budgetId: string) {
  const [lists, setLists] = useState<ShoppingList[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { request, requestOrThrow } = useApiRequest();

  // Render from the reconciled store state.
  useEffect(() => {
    const sub = shoppingListApiService.lists$.subscribe(setLists);
    return () => sub.unsubscribe();
  }, []);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      // Fetch active + archived; the page filters by the Active/Archived segment.
      await shoppingListApiService.getLists(budgetId, true);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Failed to load shopping lists',
      );
    } finally {
      setIsLoading(false);
    }
  }, [budgetId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live updates: refetch the budget's lists on any list/item SSE event (or an
  // SSE reconnect, signalled as null). Debounced; reconciled in the store.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const sub = shoppingListApiService.listsChanged$.subscribe((changed) => {
      if (changed !== null && changed !== budgetId) return;
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
      refetchTimer.current = setTimeout(() => {
        refetchTimer.current = null;
        void shoppingListApiService.getLists(budgetId, true).catch(() => {
          // Reconnect / focus healing is the backstop.
        });
      }, LISTS_REFETCH_DEBOUNCE_MS);
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, [budgetId]);

  const createList = useCallback(
    (input: CreateShoppingList) =>
      requestOrThrow(
        (opts) => shoppingListApiService.createList(budgetId, input, opts),
        {
          context: 'create shopping list',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const deleteList = useCallback(
    (listId: string) =>
      request(
        (opts) => shoppingListApiService.deleteList(budgetId, listId, opts),
        {
          context: 'delete shopping list',
          awaitSSEConfirmation: true,
          successMessage: 'List deleted',
        },
      ),
    [budgetId, request],
  );

  const renameList = useCallback(
    (listId: string, nm: string, ver?: number) =>
      requestOrThrow(
        (opts) =>
          shoppingListApiService.updateList(
            budgetId,
            listId,
            { nm, ver },
            opts,
          ),
        {
          context: 'rename shopping list',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      ),
    [budgetId, requestOrThrow],
  );

  const archiveList = useCallback(
    (listId: string, archived: boolean, ver?: number) =>
      request(
        (opts) =>
          shoppingListApiService.updateList(
            budgetId,
            listId,
            { arch: archived, ver },
            opts,
          ),
        {
          context: archived ? 'archive shopping list' : 'restore shopping list',
          awaitSSEConfirmation: true,
          successMessage: archived ? 'List archived' : 'List restored',
        },
      ),
    [budgetId, request],
  );

  // Persist a new order for the active lists. Reuses updateList per list whose
  // sort changed (lists are few per budget); the optimistic sort patch re-orders
  // the view immediately and a refetch confirms it.
  const reorderLists = useCallback(
    async (ordered: ShoppingList[]) => {
      await Promise.all(
        ordered.map((list, index) =>
          list.sort === index
            ? Promise.resolve()
            : request(
                (opts) =>
                  shoppingListApiService.updateList(
                    budgetId,
                    list.id,
                    { sort: index, ver: list.ver },
                    opts,
                  ),
                {
                  context: 'reorder shopping lists',
                  awaitSSEConfirmation: true,
                  showErrorToast: false,
                },
              ),
        ),
      );
    },
    [budgetId, request],
  );

  return {
    lists,
    isLoading,
    error,
    reload: load,
    createList,
    deleteList,
    renameList,
    archiveList,
    reorderLists,
  };
}
