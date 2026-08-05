/**
 * Reactive state for shopping lists + the open list's items (shopping-list +
 * recipes plan, sections 11, 11.1; D15).
 *
 * The shopping-list analog of `EntityStateStore`: it owns the BehaviorSubjects
 * the hooks render from, and it is the ONLY place that applies optimistic
 * changes and reconciles server snapshots. Two `OptimisticOpRegistry`s (lists,
 * items) enforce the D15 guarantee - a refetch never reverts an HTTP-committed
 * optimistic change. EVERY refetch / bootstrap / reconnect / collaborator sink
 * must call `hydrateLists` / `hydrateDetail` (which reconcile), NEVER a raw
 * setter.
 *
 * Prices are per-viewer and computed server-side (D8), so the live basket is
 * derived here as a pure function of the current items + the server's currency:
 * an optimistic add shows as one more unpriced line until a refetch prices it,
 * a delete drops its line from the total, a check-off leaves the total alone.
 * No SSE / fetch / React knowledge lives here.
 */

import { BehaviorSubject } from 'rxjs';
import type {
  ShoppingList,
  ShoppingListItem,
  ShoppingListDetail,
  EnrichedShoppingListItem,
  BasketSummary,
  CloseoutSummary,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { summarizeBasket } from '@my-eb-app/shared';
import { OptimisticOpRegistry } from '@/services/api/OptimisticOpRegistry';

/** Derive the live basket from the current items. Uses the SAME shared
 * `summarizeBasket` as the backend read model, so the local and server baskets
 * can never disagree over the same items (CLAUDE.md rule 2). */
export function deriveBasket(
  items: EnrichedShoppingListItem[],
  cur: string,
): BasketSummary {
  return summarizeBasket(items, cur);
}

/** Apply an optimistic field patch to an item, recomputing the line total
 * locally when the quantity changes on an already-priced line (purchase mode:
 * line total = unit price x quantity). Other patches (check-off, rename) leave
 * the price alone; a refetch reconciles anything this cannot compute. */
function applyItemPatch(
  item: EnrichedShoppingListItem,
  patch: Partial<EnrichedShoppingListItem>,
): EnrichedShoppingListItem {
  const next = { ...item, ...patch };
  if (
    'qty' in patch &&
    next.estSource !== 'none' &&
    next.estUnitPrice !== undefined
  ) {
    next.lineTotal = Math.round(next.estUnitPrice * (next.qty ?? 1));
  }
  return next;
}

export class ShoppingListStore {
  private static instance: ShoppingListStore;

  private listsSubject = new BehaviorSubject<ShoppingList[] | null>(null);
  private detailSubject = new BehaviorSubject<ShoppingListDetail | null>(null);

  public readonly lists$ = this.listsSubject.asObservable();
  public readonly detail$ = this.detailSubject.asObservable();

  private listOps = new OptimisticOpRegistry<ShoppingList>();
  private itemOps = new OptimisticOpRegistry<EnrichedShoppingListItem>();

  /** The currency of the open list (from the last server hydrate); the derived
   * basket carries it so an optimistic mutation never invents a wrong symbol. */
  private cur = 'USD';
  /** Which list `detail` holds, so a stray refetch for a different list is
   * ignored (the user navigated away). */
  private openListId: string | null = null;
  /** The budget the cached state belongs to. A switch clears pending ops so they
   * can never re-apply onto another budget's data (mirrors EntityStateStore). */
  private budgetId: string | null = null;

  /** Reset everything on a budget switch so stale optimistic ops cannot leak. */
  private ensureBudget(budgetId: string): void {
    if (this.budgetId === budgetId) return;
    this.budgetId = budgetId;
    this.listOps.clearAll();
    this.itemOps.clearAll();
    this.openListId = null;
  }

  protected constructor() {}

  static getInstance(): ShoppingListStore {
    if (!ShoppingListStore.instance) {
      ShoppingListStore.instance = new ShoppingListStore();
    }
    return ShoppingListStore.instance;
  }

  get currentLists(): ShoppingList[] | null {
    return this.listsSubject.value;
  }

  get currentDetail(): ShoppingListDetail | null {
    return this.detailSubject.value;
  }

  get openListIdValue(): string | null {
    return this.openListId;
  }

  // ============= LISTS =============

  /** Apply a server lists snapshot, reconciled against pending list ops. */
  hydrateLists(budgetId: string, server: ShoppingList[]): void {
    this.ensureBudget(budgetId);
    this.listsSubject.next(this.listOps.reconcile(server));
  }

  /** Optimistically add a list; returns the rollback to run on HTTP failure. */
  optimisticAddList(temp: ShoppingList): () => void {
    this.listOps.register(temp.id, { kind: 'present', entity: temp });
    const prev = this.currentLists ?? [];
    this.listsSubject.next([...prev, temp]);
    return () => {
      this.listOps.clear(temp.id);
      this.listsSubject.next(
        (this.currentLists ?? []).filter((l) => l.id !== temp.id),
      );
    };
  }

  /** Swap the temp list for the server row and re-key its presence op to the
   * real id (so a stale refetch still re-adds it until the server reflects it). */
  confirmAddList(tempId: string, real: ShoppingList): void {
    this.listOps.clear(tempId);
    this.listOps.register(real.id, { kind: 'present', entity: real });
    this.listsSubject.next(
      (this.currentLists ?? []).map((l) => (l.id === tempId ? real : l)),
    );
  }

  /** Optimistically delete a list; returns the rollback. The absence op persists
   * past HTTP success so a stale refetch cannot resurrect it (it self-clears
   * once the server's snapshot drops the id). */
  optimisticDeleteList(id: string): () => void {
    const prev = this.currentLists ?? [];
    const idx = prev.findIndex((l) => l.id === id);
    const removed = idx >= 0 ? prev[idx] : undefined;
    this.listOps.register(id, { kind: 'absent' });
    this.listsSubject.next(prev.filter((l) => l.id !== id));
    return () => {
      this.listOps.clear(id);
      if (removed) {
        const next = [...(this.currentLists ?? [])];
        next.splice(Math.min(idx, next.length), 0, removed); // restore in place
        this.listsSubject.next(next);
      }
    };
  }

  /** Optimistically apply a list field change (rename / archive / sort). */
  optimisticPatchList(id: string, patch: Partial<ShoppingList>): () => void {
    const prev = this.currentLists ?? [];
    const before = prev.find((l) => l.id === id);
    this.listOps.register(id, {
      kind: 'patch',
      patch,
      satisfied: (s) =>
        Object.entries(patch).every(
          ([k, v]) => s[k as keyof ShoppingList] === v,
        ),
    });
    this.listsSubject.next(
      prev.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    );
    return () => {
      this.listOps.clear(id);
      if (before) {
        this.listsSubject.next(
          (this.currentLists ?? []).map((l) => (l.id === id ? before : l)),
        );
      }
    };
  }

  // ============= DETAIL (items) =============

  /** Apply a server list-detail snapshot, reconciled against pending item ops.
   * Ignored when it is not for the open list (the user navigated away).
   *
   * `closeout` is the server's post-shop summary. It is rebuilt from the server
   * snapshot on every hydrate rather than carried forward, because a later
   * refetch that no longer carries one must clear the banner; passing it through
   * is what makes the banner reachable at all (the detail is rebuilt here, so a
   * field omitted here can never reach the page).
   */
  hydrateDetail(
    budgetId: string,
    list: ShoppingList,
    serverItems: EnrichedShoppingListItem[],
    cur: string,
    closeout?: CloseoutSummary,
  ): void {
    this.ensureBudget(budgetId);
    if (this.openListId !== null && list.id !== this.openListId) return;
    this.openListId = list.id;
    this.cur = cur;
    const items = this.itemOps.reconcile(serverItems);
    this.detailSubject.next({
      list,
      items,
      basket: deriveBasket(items, cur),
      ...(closeout && { closeout }),
    });
  }

  /** Set which list is open (clears the prior list's detail + item ops so they
   * cannot leak onto the next list). */
  openList(listId: string): void {
    if (this.openListId === listId) return;
    this.itemOps.clearAll();
    this.openListId = listId;
    this.detailSubject.next(null);
  }

  private pushDetailItems(items: EnrichedShoppingListItem[]): void {
    const cur = this.currentDetail;
    if (!cur) return;
    this.detailSubject.next({
      ...cur,
      items,
      basket: deriveBasket(items, this.cur),
    });
  }

  /** Optimistically add an item (shown unpriced until a refetch prices it). */
  optimisticAddItem(temp: EnrichedShoppingListItem): () => void {
    this.itemOps.register(temp.id, { kind: 'present', entity: temp });
    const items = [...(this.currentDetail?.items ?? []), temp];
    this.pushDetailItems(items);
    return () => {
      this.itemOps.clear(temp.id);
      this.pushDetailItems(
        (this.currentDetail?.items ?? []).filter((i) => i.id !== temp.id),
      );
    };
  }

  /** Swap a temp item for the server row (unpriced until the next refetch) and
   * re-key its presence op to the real id. */
  confirmAddItem(tempId: string, real: ShoppingListItem): void {
    this.itemOps.clear(tempId);
    const enriched: EnrichedShoppingListItem = { ...real, estSource: 'none' };
    this.itemOps.register(real.id, { kind: 'present', entity: enriched });
    this.pushDetailItems(
      (this.currentDetail?.items ?? []).map((i) =>
        i.id === tempId ? enriched : i,
      ),
    );
  }

  /**
   * Optimistically change an item's fields. The common caller is check-off
   * (`{ chk }`), where the total is unchanged (the line stays in the basket,
   * just acquired); inline edits (`{ qty }`, `{ nm }`, `{ manPrice }`) also
   * flow through here. On a quantity change the line total is recomputed
   * locally from the already-resolved unit price so the basket stays live
   * without a round trip (purchase mode = unitPrice x qty); a refetch then
   * confirms it. Returns the rollback to run on HTTP failure.
   */
  optimisticUpdateItem(
    id: string,
    patch: Partial<EnrichedShoppingListItem>,
  ): () => void {
    const before = (this.currentDetail?.items ?? []).find((i) => i.id === id);
    this.itemOps.register(id, {
      kind: 'patch',
      patch,
      satisfied: (s) =>
        (Object.keys(patch) as Array<keyof EnrichedShoppingListItem>).every(
          (k) => s[k] === patch[k],
        ),
    });
    this.pushDetailItems(
      (this.currentDetail?.items ?? []).map((i) =>
        i.id === id ? applyItemPatch(i, patch) : i,
      ),
    );
    return () => {
      this.itemOps.clear(id);
      if (before) {
        this.pushDetailItems(
          (this.currentDetail?.items ?? []).map((i) =>
            i.id === id ? before : i,
          ),
        );
      }
    };
  }

  /** Optimistically delete an item; its line leaves the basket. The absence op
   * persists past HTTP success (self-clears once the server drops the id). */
  optimisticDeleteItem(id: string): () => void {
    const cur = this.currentDetail?.items ?? [];
    const idx = cur.findIndex((i) => i.id === id);
    const before = idx >= 0 ? cur[idx] : undefined;
    this.itemOps.register(id, { kind: 'absent' });
    this.pushDetailItems(cur.filter((i) => i.id !== id));
    return () => {
      this.itemOps.clear(id);
      if (before) {
        const next = [...(this.currentDetail?.items ?? [])];
        next.splice(Math.min(idx, next.length), 0, before); // restore in place
        this.pushDetailItems(next);
      }
    };
  }

  /** Stop protecting an item op (undo of a delete/check the user reversed). */
  clearItemOp(id: string): void {
    this.itemOps.clear(id);
  }

  /** Drop everything (sign-out), rolling pending ops away. */
  reset(): void {
    this.listOps.clearAll();
    this.itemOps.clearAll();
    this.openListId = null;
    this.budgetId = null;
    this.cur = 'USD';
    this.listsSubject.next(null);
    this.detailSubject.next(null);
  }
}

export const shoppingListStore = ShoppingListStore.getInstance();
