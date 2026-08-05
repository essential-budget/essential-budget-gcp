/**
 * ShoppingListApiService - list/item CRUD + live sync (shopping-list + recipes
 * plan, sections 10, 11, 11.1; D15).
 *
 * The HTTP + SSE layer over `ShoppingListStore`. Every mutation is
 * HTTP-authoritative (plan D15): it applies the optimistic change through the
 * store (registering a reconciliation op), calls the API, and on HTTP FAILURE
 * rolls back and RE-THROWS - it never swallows an error (the incident's sibling
 * bug). On success the optimistic op stays registered until a refetch confirms
 * the server reflects it, so a slow / missed / absent SSE echo can never revert
 * a committed change.
 *
 * Liveness mirrors the receipts service: a `shopping-list` / `shopping-list-item`
 * SSE event (or an SSE reconnect) emits a `listsChanged$` / `itemsChanged$`
 * signal, and the hooks debounce-refetch the affected view. Because prices are
 * per-viewer (D8), a refetch is also how an optimistically-added item gets
 * priced - the SSE item payload carries no price. All refetch sinks land in
 * the store's reconciling `hydrate*` methods, never a raw setter.
 */

import { Subject } from 'rxjs';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { generateCorrelationId } from '@eb-app/sse-client';
import type {
  ShoppingList,
  ShoppingListItem,
  ShoppingListSummary,
  ShoppingListDetail,
  EnrichedShoppingListItem,
  CreateShoppingList,
  UpdateShoppingList,
  CreateShoppingListItem,
  UpdateShoppingListItem,
  ShoppingSuggestion,
  ListStoreComparison,
  ReplenishResult,
  ListBudgetForecast,
  AssignableMember,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { AssignableMembersResponseSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import { ShoppingListStore } from './ShoppingListStore';

/** Which list a detail refetch is for (null = refetch regardless, e.g. on an
 * SSE reconnect where the budget is unknown). */
export interface ItemsChangedSignal {
  budgetId: string;
  listId: string;
}

export class ShoppingListApiService {
  private static instance: ShoppingListApiService;

  private apiClient = ApiClient.getInstance();
  private store = ShoppingListStore.getInstance();

  private listsChangedSubject = new Subject<string | null>();
  private itemsChangedSubject = new Subject<ItemsChangedSignal | null>();

  /** Fires the budgetId whose lists changed (null = reconnect: refetch anyway). */
  public readonly listsChanged$ = this.listsChangedSubject.asObservable();
  /** Fires the list whose items changed (null = reconnect: refetch the open one). */
  public readonly itemsChanged$ = this.itemsChangedSubject.asObservable();

  public readonly lists$ = this.store.lists$;
  public readonly detail$ = this.store.detail$;

  /** Mark which list the detail view is showing (clears the prior list's
   * optimistic item ops so they cannot leak onto the next list). */
  openList(listId: string): void {
    this.store.openList(listId);
  }

  protected constructor() {
    // A reconnect may have missed events: invalidate both views. The reconciler
    // in the store protects any still-pending optimistic op across the refetch.
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      this.listsChangedSubject.next(null);
      this.itemsChangedSubject.next(null);
    });

    dataSyncSSE.subscribe('shopping-list', (event) =>
      this.handleListEvent(
        event as {
          budgetId: string;
          entityId: string;
          data: ShoppingListSummary;
        },
      ),
    );
    dataSyncSSE.subscribe('shopping-list-item', (event) =>
      this.handleItemEvent(
        event as {
          budgetId: string;
          listId: string;
          data: ShoppingListItem;
        },
      ),
    );
  }

  static getInstance(): ShoppingListApiService {
    if (!ShoppingListApiService.instance) {
      ShoppingListApiService.instance = new ShoppingListApiService();
    }
    return ShoppingListApiService.instance;
  }

  // ============= SSE -> refetch signals =============

  private handleListEvent(event: { budgetId: string; entityId: string }): void {
    this.listsChangedSubject.next(event.budgetId);
    // A header change (rename / archive / item count) on the OPEN list should
    // also refresh its detail.
    if (this.store.openListIdValue === event.entityId) {
      this.itemsChangedSubject.next({
        budgetId: event.budgetId,
        listId: event.entityId,
      });
    }
  }

  private handleItemEvent(event: { budgetId: string; listId: string }): void {
    this.itemsChangedSubject.next({
      budgetId: event.budgetId,
      listId: event.listId,
    });
    // An item add/delete shifts the header's item count on the lists screen.
    this.listsChangedSubject.next(event.budgetId);
  }

  // ============= reads (hydrate the store, reconciled) =============

  async getLists(
    budgetId: string,
    includeArchived = false,
  ): Promise<ShoppingList[]> {
    const { lists } = await this.apiClient.request<{ lists: ShoppingList[] }>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists${includeArchived ? '?archived=true' : ''}`,
    );
    this.store.hydrateLists(budgetId, lists);
    return lists;
  }

  async getDetail(
    budgetId: string,
    listId: string,
  ): Promise<ShoppingListDetail> {
    const detail = await this.apiClient.request<ShoppingListDetail>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists/${listId}`,
    );
    this.store.hydrateDetail(
      budgetId,
      detail.list,
      detail.items,
      detail.basket.cur,
      detail.closeout,
    );
    return detail;
  }

  async getSuggestions(
    budgetId: string,
    query: string,
  ): Promise<ShoppingSuggestion[]> {
    const { suggestions } = await this.apiClient.request<{
      suggestions: ShoppingSuggestion[];
    }>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists/autocomplete?q=${encodeURIComponent(query)}`,
    );
    return suggestions;
  }

  // ============= intelligence reads (on-demand, not stored) =============
  // Computed read payloads for the insight cards/sheets; they do not hydrate the
  // reconciled item store (they are not list items), so they are plain fetches.

  async getStoreComparison(
    budgetId: string,
    listId: string,
  ): Promise<ListStoreComparison> {
    return this.apiClient.request<ListStoreComparison>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/store-comparison`,
    );
  }

  async getReplenish(
    budgetId: string,
    listId: string,
  ): Promise<ReplenishResult> {
    return this.apiClient.request<ReplenishResult>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/replenish`,
    );
  }

  async getListBudgetForecast(
    budgetId: string,
    listId: string,
  ): Promise<ListBudgetForecast> {
    return this.apiClient.request<ListBudgetForecast>(
      'GET',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/budget-forecast`,
    );
  }

  /**
   * The budget's assignable members (roster for the list-item assignee picker,
   * plan 7.1b / D12 model C). A plain authenticated GET, not an entity the
   * stores hold: it carries no price and never mutates a list, so it needs no
   * optimistic op and no SSE entity. Backend gates it on EDIT access via atomic
   * `budget_access` RLS (D12 guardrail 2); we re-validate the {pgUserId, label}
   * shape defensively. Throws on HTTP failure (the caller surfaces it).
   */
  async getAssignableMembers(budgetId: string): Promise<AssignableMember[]> {
    const raw = await this.apiClient.request<unknown>(
      'GET',
      `/api/budgets/${budgetId}/assignable-members`,
    );
    return AssignableMembersResponseSchema.parse(raw);
  }

  // ============= list mutations (optimistic, HTTP-authoritative) =============

  async createList(
    budgetId: string,
    input: CreateShoppingList,
    opts?: ApiCallOptions,
  ): Promise<ShoppingList> {
    const tempId = `temp-${opts?.correlationId ?? generateCorrelationId()}`;
    const rollback = this.store.optimisticAddList(
      this.makeTempList(tempId, budgetId, input),
    );
    try {
      const real = await this.apiClient.request<ShoppingList>(
        'POST',
        `/api/budgets/${budgetId}/shopping-lists`,
        input,
        { correlationId: opts?.correlationId },
      );
      this.store.confirmAddList(tempId, real);
      return real;
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async updateList(
    budgetId: string,
    listId: string,
    patch: UpdateShoppingList,
    opts?: ApiCallOptions,
  ): Promise<ShoppingList> {
    const rollback = this.store.optimisticPatchList(
      listId,
      pickListPatch(patch),
    );
    try {
      return await this.apiClient.request<ShoppingList>(
        'PUT',
        `/api/budgets/${budgetId}/shopping-lists/${listId}`,
        patch,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async deleteList(
    budgetId: string,
    listId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const rollback = this.store.optimisticDeleteList(listId);
    try {
      await this.apiClient.request(
        'DELETE',
        `/api/budgets/${budgetId}/shopping-lists/${listId}`,
        undefined,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  // ============= item mutations (optimistic, HTTP-authoritative) =============

  async addItem(
    budgetId: string,
    listId: string,
    input: CreateShoppingListItem,
    opts?: ApiCallOptions,
  ): Promise<ShoppingListItem> {
    const tempId = `temp-${opts?.correlationId ?? generateCorrelationId()}`;
    const rollback = this.store.optimisticAddItem(
      this.makeTempItem(tempId, budgetId, listId, input),
    );
    try {
      const real = await this.apiClient.request<ShoppingListItem>(
        'POST',
        `/api/budgets/${budgetId}/shopping-lists/${listId}/items`,
        input,
        { correlationId: opts?.correlationId },
      );
      this.store.confirmAddItem(tempId, real);
      return real;
    } catch (error) {
      rollback();
      throw error;
    }
  }

  /**
   * Update an item (check-off, qty, rename, manual price, assign). The
   * displayable fields apply optimistically; price-affecting changes the client
   * cannot compute (manual price, canonical) reconcile on the refetch the caller
   * triggers via `itemsChanged$`.
   */
  async updateItem(
    budgetId: string,
    listId: string,
    itemId: string,
    patch: UpdateShoppingListItem,
    opts?: ApiCallOptions,
  ): Promise<ShoppingListItem> {
    const rollback = this.store.optimisticUpdateItem(
      itemId,
      pickItemPatch(patch),
    );
    try {
      return await this.apiClient.request<ShoppingListItem>(
        'PUT',
        `/api/budgets/${budgetId}/shopping-lists/${listId}/items/${itemId}`,
        patch,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async deleteItem(
    budgetId: string,
    listId: string,
    itemId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const rollback = this.store.optimisticDeleteItem(itemId);
    try {
      await this.apiClient.request(
        'DELETE',
        `/api/budgets/${budgetId}/shopping-lists/${listId}/items/${itemId}`,
        undefined,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  // ============= materialize onto a list (drag-and-drop, D16) =============
  // One or more recipes / past receipts are merged-by-canonical into the list
  // server-side (plan section 5 primitive 2). Unlike a single add there is no
  // useful optimistic placeholder for a bulk merge whose final shape (which lines
  // merged, the summed quantities) only the server knows, so these are plain
  // HTTP-authoritative POSTs: on success the caller refetches the detail, which
  // hydrates through the store reconciler and prices the merged items in the
  // viewer's context (D8). On HTTP failure they re-throw (never swallow, D15).

  /** Materialize one or more recipes (each scaled by servings) into the list. */
  async addRecipesToList(
    budgetId: string,
    listId: string,
    recipes: Array<{ recipeId: string; scale?: number }>,
    opts?: ApiCallOptions,
  ): Promise<ShoppingListItem[]> {
    const { items } = await this.apiClient.request<{
      items: ShoppingListItem[];
    }>(
      'POST',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/add-recipes`,
      { recipes },
      { correlationId: opts?.correlationId },
    );
    return items;
  }

  /** Materialize one or more past receipts' product lines into the list (no
   * scaling; discount / non-product lines are excluded server-side, D16). */
  async addReceiptsToList(
    budgetId: string,
    listId: string,
    receiptIds: string[],
    opts?: ApiCallOptions,
  ): Promise<ShoppingListItem[]> {
    const { items } = await this.apiClient.request<{
      items: ShoppingListItem[];
    }>(
      'POST',
      `/api/budgets/${budgetId}/shopping-lists/${listId}/add-receipts`,
      { receiptIds },
      { correlationId: opts?.correlationId },
    );
    return items;
  }

  // ============= temp builders (optimistic placeholders) =============

  private nextListSort(): number {
    const lists = this.store.currentLists ?? [];
    return lists.reduce((m, l) => Math.max(m, l.sort), 0) + 1;
  }

  private nextItemSort(): number {
    const items = this.store.currentDetail?.items ?? [];
    return items.reduce((m, i) => Math.max(m, i.sort), 0) + 1;
  }

  private makeTempList(
    id: string,
    budgetId: string,
    input: CreateShoppingList,
  ): ShoppingList {
    return {
      id,
      bgt: budgetId,
      nm: input.nm,
      arch: false,
      sort: this.nextListSort(),
      itemCount: 0,
      cre: new Date(),
      upd: new Date(),
      ver: 1,
    };
  }

  private makeTempItem(
    id: string,
    budgetId: string,
    listId: string,
    input: CreateShoppingListItem,
  ): EnrichedShoppingListItem {
    return {
      id,
      listId,
      bgt: budgetId,
      ...(input.prod && { prod: input.prod }),
      taxonomyVer: 1,
      nm: input.nm,
      ...(input.raw && { raw: input.raw }),
      ...(input.brand && { brand: input.brand }),
      qty: input.qty ?? 1,
      ...(input.unit && { unit: input.unit }),
      ...(input.catHint && { catHint: input.catHint }),
      ...(input.note && { note: input.note }),
      ...(input.manPrice !== undefined && { manPrice: input.manPrice }),
      chk: false,
      sort: this.nextItemSort(),
      cre: new Date(),
      upd: new Date(),
      ver: 1,
      estSource: 'none', // unpriced until the post-add refetch prices it
    };
  }
}

/** The list fields a patch changes that the UI shows instantly. */
function pickListPatch(patch: UpdateShoppingList): Partial<ShoppingList> {
  const out: Partial<ShoppingList> = {};
  if (patch.nm !== undefined) out.nm = patch.nm;
  if (patch.arch !== undefined) out.arch = patch.arch;
  if (patch.sort !== undefined) out.sort = patch.sort;
  return out;
}

/** The item fields a patch changes that the UI shows instantly (check-off,
 * quantity, rename). Price-affecting fields reconcile on refetch. */
function pickItemPatch(
  patch: UpdateShoppingListItem,
): Partial<EnrichedShoppingListItem> {
  const out: Partial<EnrichedShoppingListItem> = {};
  if (patch.chk !== undefined) out.chk = patch.chk;
  if (patch.qty !== undefined) out.qty = patch.qty;
  if (patch.nm !== undefined) out.nm = patch.nm;
  return out;
}

export const shoppingListApiService = ShoppingListApiService.getInstance();
