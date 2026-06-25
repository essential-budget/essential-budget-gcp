/**
 * Open-list detail state hook (shopping-list + recipes plan, sections 7.1, 11,
 * 11.1).
 *
 * Renders the list header + priced items + live basket from the store's
 * reconciled `detail$`. Item mutations (add / check-off / edit / delete) apply
 * optimistically in the service and are HTTP-authoritative (D15); after each
 * one - and on every `shopping-list-item` SSE event for this list - a debounced
 * detail refetch re-prices in the viewer's context (the SSE item payload
 * carries no price, D8) and the store reconciler protects any still-pending op
 * across it. All mutations pass `(opts)` with `awaitSSEConfirmation`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ShoppingListDetail,
  EnrichedShoppingListItem,
  CreateShoppingListItem,
  UpdateShoppingListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { shoppingListApiService } from '../services/ShoppingListApiService';

export const DETAIL_REFETCH_DEBOUNCE_MS = 250;

export function useShoppingListDetail(budgetId: string, listId: string) {
  const [detail, setDetail] = useState<ShoppingListDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { request, requestOrThrow } = useApiRequest();

  // Tell the store which list is open (clears the prior list's pending ops).
  useEffect(() => {
    shoppingListApiService.openList(listId);
  }, [listId]);

  // Render from the reconciled store state, ignoring a stray emit for another
  // list mid-navigation.
  useEffect(() => {
    const sub = shoppingListApiService.detail$.subscribe((d) => {
      if (d && d.list.id !== listId) return;
      setDetail(d);
    });
    return () => sub.unsubscribe();
  }, [listId]);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      await shoppingListApiService.getDetail(budgetId, listId);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load list');
    } finally {
      setIsLoading(false);
    }
  }, [budgetId, listId]);

  useEffect(() => {
    void load();
  }, [load]);

  // One debounced refetch path, shared by SSE events and post-mutation pricing.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => {
      refetchTimer.current = null;
      void shoppingListApiService.getDetail(budgetId, listId).catch(() => {
        // Reconnect / focus healing is the backstop.
      });
    }, DETAIL_REFETCH_DEBOUNCE_MS);
  }, [budgetId, listId]);

  useEffect(() => {
    const sub = shoppingListApiService.itemsChanged$.subscribe((sig) => {
      if (sig !== null && sig.listId !== listId) return;
      scheduleRefetch();
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, [listId, scheduleRefetch]);

  const addItem = useCallback(
    (input: CreateShoppingListItem) =>
      request(
        (opts) => shoppingListApiService.addItem(budgetId, listId, input, opts),
        {
          context: 'add item',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch, // price the new item in the viewer's context
        },
      ),
    [budgetId, listId, request, scheduleRefetch],
  );

  const setItemChecked = useCallback(
    (item: EnrichedShoppingListItem, checked: boolean) =>
      request(
        (opts) =>
          shoppingListApiService.updateItem(
            budgetId,
            listId,
            item.id,
            { chk: checked, ver: item.ver },
            opts,
          ),
        {
          context: checked ? 'check off item' : 'uncheck item',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
          onVersionConflict: () => scheduleRefetch(),
        },
      ),
    [budgetId, listId, request, scheduleRefetch],
  );

  // Assign / claim / unassign (D12 model C). Tap-to-act, no modal - so this
  // mirrors `setItemChecked` (the canonical tap-to-act item mutation): plain
  // `request`, which surfaces both normal-error and version-conflict toasts
  // itself, instead of borrowing `editItem` (built for the modal's
  // StandardModalLayout seam, which swallows the throw + suppresses the toast).
  // `asgn` = a member's pgUserId; null clears it. HTTP-authoritative +
  // version-stamped + awaitSSEConfirmation; the reconciled refetch re-prices
  // and restores true server state if the optimistic op rolls back.
  const assignItem = useCallback(
    (item: EnrichedShoppingListItem, asgn: string | null) =>
      request(
        (opts) =>
          shoppingListApiService.updateItem(
            budgetId,
            listId,
            item.id,
            { asgn, ver: item.ver },
            opts,
          ),
        {
          context: 'assign item',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
          onVersionConflict: () => scheduleRefetch(),
        },
      ),
    [budgetId, listId, request, scheduleRefetch],
  );

  // Throws on failure so the edit modal's StandardModalLayout can surface it.
  const editItem = useCallback(
    (item: EnrichedShoppingListItem, patch: UpdateShoppingListItem) =>
      requestOrThrow(
        (opts) =>
          shoppingListApiService.updateItem(
            budgetId,
            listId,
            item.id,
            { ...patch, ver: item.ver },
            opts,
          ),
        {
          context: 'update item',
          awaitSSEConfirmation: true,
          showErrorToast: false,
          onSuccess: scheduleRefetch,
          onVersionConflict: () => scheduleRefetch(),
        },
      ),
    [budgetId, listId, requestOrThrow, scheduleRefetch],
  );

  const deleteItem = useCallback(
    (item: EnrichedShoppingListItem) =>
      request(
        (opts) =>
          shoppingListApiService.deleteItem(budgetId, listId, item.id, opts),
        {
          context: 'delete item',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, listId, request, scheduleRefetch],
  );

  // Delete the whole list (detail-page toolbar action). Same canonical `request`
  // path the lists overview uses, so the lists store reconciles via SSE when the
  // page navigates back. The caller navigates away on success.
  const deleteList = useCallback(
    () =>
      request(
        (opts) => shoppingListApiService.deleteList(budgetId, listId, opts),
        {
          context: 'delete shopping list',
          awaitSSEConfirmation: true,
          successMessage: 'List deleted',
        },
      ),
    [budgetId, listId, request],
  );

  // Drag-and-drop / add-from-source (D16): bulk merge-by-canonical, server-side.
  // Both refetch on success so the merged items are priced in the viewer's
  // context. `requestOrThrow` so the AddToListSheet's StandardModalLayout can
  // surface a failure and stay open.
  const addRecipes = useCallback(
    (recipes: Array<{ recipeId: string; scale?: number }>) =>
      requestOrThrow(
        (opts) =>
          shoppingListApiService.addRecipesToList(
            budgetId,
            listId,
            recipes,
            opts,
          ),
        {
          context: 'add recipes to list',
          awaitSSEConfirmation: true,
          showErrorToast: false,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, listId, requestOrThrow, scheduleRefetch],
  );

  const addReceipts = useCallback(
    (receiptIds: string[]) =>
      requestOrThrow(
        (opts) =>
          shoppingListApiService.addReceiptsToList(
            budgetId,
            listId,
            receiptIds,
            opts,
          ),
        {
          context: 'add receipts to list',
          awaitSSEConfirmation: true,
          showErrorToast: false,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, listId, requestOrThrow, scheduleRefetch],
  );

  return {
    detail,
    isLoading,
    error,
    reload: load,
    addItem,
    setItemChecked,
    assignItem,
    editItem,
    deleteItem,
    deleteList,
    addRecipes,
    addReceipts,
  };
}
