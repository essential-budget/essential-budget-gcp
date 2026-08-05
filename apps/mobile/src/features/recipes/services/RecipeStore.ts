/**
 * Reactive state for recipes + the open recipe's detail (shopping-list + recipes
 * plan, sections 11, 11.1; D15). The recipe analog of `ShoppingListStore`, built
 * on the single-source-of-truth invariant (mutation-pipeline.md "Core invariants").
 *
 * `recipes$` is the ONE cache of recipe headers - every refetch / bootstrap /
 * reconnect / collaborator sink reconciles into it (`hydrateRecipes` /
 * `hydrateDetail`), never a raw setter, so a stale refetch never reverts an
 * HTTP-committed optimistic create/delete/rename (the 2026-06-20 stale-clobber
 * incident). The open recipe's detail is a DERIVED selector: its header is read
 * from `recipes$` (so a pending rename/delete shows with no second copy to
 * hand-sync), and its detail-only data - ingredients + the per-viewer priced
 * "cost to make" (D8/D13) - is a separate, HTTP-authoritative payload (ingredients
 * are replaced wholesale and re-priced server-side; an edit saves then refetches
 * the cost). No SSE / fetch / React knowledge lives here.
 */

import { BehaviorSubject, combineLatest } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import type {
  Recipe,
  RecipeDetail,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { OptimisticOpRegistry } from '@/services/api/OptimisticOpRegistry';

/** The open recipe's detail-only data, keyed to one recipe. The header is NOT
 * here - it is read from the `recipes$` cache so there is one source of truth. */
interface RecipeDetailPayload {
  recipeId: string;
  ingredients: RecipeDetail['ingredients'];
  cost: RecipeDetail['cost'];
  /** Photos travel with the detail payload. This field is REQUIRED rather than
   * optional on purpose: the store rebuilds detail by hand in four places, and
   * an optional field is exactly how one of them silently drops it between the
   * HTTP read and `detail$` (the bug closeout-hydration.test.ts documents one
   * store over). Required means the compiler finds every site instead. */
  images: RecipeDetail['images'];
}

/** Compose the open recipe's detail from the header cache + the detail payload:
 * the header is the live cache record (so an optimistic rename/delete shows), the
 * ingredients + cost are the payload. Null when there is no payload, or when the
 * recipe is absent from the cache (optimistically deleted / not loaded). */
function composeDetail(
  recipes: Recipe[] | null,
  payload: RecipeDetailPayload | null,
): RecipeDetail | null {
  if (!payload) return null;
  const recipe = (recipes ?? []).find((r) => r.id === payload.recipeId);
  if (!recipe) return null;
  return {
    recipe,
    ingredients: payload.ingredients,
    cost: payload.cost,
    images: payload.images,
  };
}

/** Two composed details are equal when their parts are the same references, so a
 * `recipes$` emit that does not change the open recipe collapses to no re-render. */
function sameComposedDetail(
  a: RecipeDetail | null,
  b: RecipeDetail | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.recipe === b.recipe &&
    a.ingredients === b.ingredients &&
    a.cost === b.cost &&
    a.images === b.images
  );
}

export class RecipeStore {
  private static instance: RecipeStore;

  /** The ONE cache of recipe headers (the single source of truth). */
  private recipesSubject = new BehaviorSubject<Recipe[] | null>(null);
  /** The open recipe's detail-only data; its header comes from `recipes$`. */
  private detailPayloadSubject =
    new BehaviorSubject<RecipeDetailPayload | null>(null);

  public readonly recipes$ = this.recipesSubject.asObservable();
  /** The open recipe's full detail, DERIVED from the header cache + the payload. */
  public readonly detail$ = combineLatest([
    this.recipesSubject,
    this.detailPayloadSubject,
  ]).pipe(
    map(([recipes, payload]) => composeDetail(recipes, payload)),
    distinctUntilChanged(sameComposedDetail),
  );

  private recipeOps = new OptimisticOpRegistry<Recipe>();

  /** Which recipe the detail payload is for, so a stray refetch for a different
   * recipe is ignored (the user navigated away). */
  private openRecipeId: string | null = null;
  /** The budget the cached state belongs to. A switch clears pending ops so they
   * can never re-apply onto another budget's data (mirrors ShoppingListStore). */
  private budgetId: string | null = null;

  /** Reset on a budget switch so stale optimistic ops cannot leak. */
  private ensureBudget(budgetId: string): void {
    if (this.budgetId === budgetId) return;
    this.budgetId = budgetId;
    this.recipeOps.clearAll();
    this.openRecipeId = null;
    this.detailPayloadSubject.next(null);
  }

  protected constructor() {}

  static getInstance(): RecipeStore {
    if (!RecipeStore.instance) {
      RecipeStore.instance = new RecipeStore();
    }
    return RecipeStore.instance;
  }

  get currentRecipes(): Recipe[] | null {
    return this.recipesSubject.value;
  }

  get currentDetail(): RecipeDetail | null {
    return composeDetail(this.currentRecipes, this.detailPayloadSubject.value);
  }

  get openRecipeIdValue(): string | null {
    return this.openRecipeId;
  }

  // ============= RECIPES (the single header cache) =============

  /** Apply a server recipes snapshot, reconciled against pending recipe ops. */
  hydrateRecipes(budgetId: string, server: Recipe[]): void {
    this.ensureBudget(budgetId);
    this.recipesSubject.next(this.recipeOps.reconcile(server));
  }

  /** Optimistically add a recipe; returns the rollback to run on HTTP failure. */
  optimisticAddRecipe(temp: Recipe): () => void {
    this.recipeOps.register(temp.id, { kind: 'present', entity: temp });
    const prev = this.currentRecipes ?? [];
    this.recipesSubject.next([...prev, temp]);
    return () => {
      this.recipeOps.clear(temp.id);
      this.recipesSubject.next(
        (this.currentRecipes ?? []).filter((r) => r.id !== temp.id),
      );
    };
  }

  /** Swap the temp recipe for the server row and re-key its presence op to the
   * real id (so a stale refetch still re-adds it until the server reflects it). */
  confirmAddRecipe(tempId: string, real: Recipe): void {
    this.recipeOps.clear(tempId);
    this.recipeOps.register(real.id, { kind: 'present', entity: real });
    this.recipesSubject.next(
      (this.currentRecipes ?? []).map((r) => (r.id === tempId ? real : r)),
    );
  }

  /** Optimistically delete a recipe; returns the rollback. The absence op persists
   * past HTTP success so a stale refetch cannot resurrect it (it self-clears once
   * the server's snapshot drops the id). The open detail derives from the cache,
   * so removing the header here nulls the detail automatically. */
  optimisticDeleteRecipe(id: string): () => void {
    const prev = this.currentRecipes ?? [];
    const idx = prev.findIndex((r) => r.id === id);
    const removed = idx >= 0 ? prev[idx] : undefined;
    this.recipeOps.register(id, { kind: 'absent' });
    this.recipesSubject.next(prev.filter((r) => r.id !== id));
    return () => {
      this.recipeOps.clear(id);
      if (removed) {
        const next = [...(this.currentRecipes ?? [])];
        next.splice(Math.min(idx, next.length), 0, removed); // restore in place
        this.recipesSubject.next(next);
      }
    };
  }

  /** Optimistically apply a recipe field change (rename / archive / sort). The
   * open detail's header derives from the cache, so it reflects this with no
   * second copy to keep in sync. */
  optimisticPatchRecipe(id: string, patch: Partial<Recipe>): () => void {
    const prev = this.currentRecipes ?? [];
    const before = prev.find((r) => r.id === id);
    this.recipeOps.register(id, {
      kind: 'patch',
      patch,
      satisfied: (s) =>
        Object.entries(patch).every(([k, v]) => s[k as keyof Recipe] === v),
    });
    this.recipesSubject.next(
      prev.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
    return () => {
      this.recipeOps.clear(id);
      if (before) {
        this.recipesSubject.next(
          (this.currentRecipes ?? []).map((r) => (r.id === id ? before : r)),
        );
      }
    };
  }

  // ============= DETAIL (derived header + HTTP-authoritative payload) =============

  /** Apply a server recipe-detail snapshot. Ignored when it is not for the open
   * recipe (the user navigated away). The header is UPSERTED into the single
   * recipes cache (op-aware, single-entity via `reconcileOne` - it can never clear
   * another recipe's op), and the ingredients + priced cost become the detail
   * payload. The detail the hook sees is then the derived selector over both. */
  hydrateDetail(budgetId: string, detail: RecipeDetail): void {
    this.ensureBudget(budgetId);
    if (this.openRecipeId !== null && detail.recipe.id !== this.openRecipeId) {
      return;
    }
    this.openRecipeId = detail.recipe.id;
    const header = this.recipeOps.reconcileOne(detail.recipe);
    const prev = this.currentRecipes ?? [];
    if (!header) {
      // Optimistically deleted: keep it out of the cache and drop the payload.
      this.recipesSubject.next(prev.filter((r) => r.id !== detail.recipe.id));
      this.detailPayloadSubject.next(null);
      return;
    }
    this.recipesSubject.next(
      prev.some((r) => r.id === header.id)
        ? prev.map((r) => (r.id === header.id ? header : r))
        : [...prev, header],
    );
    this.detailPayloadSubject.next({
      recipeId: detail.recipe.id,
      ingredients: detail.ingredients,
      cost: detail.cost,
      images: detail.images,
    });
  }

  /** Set which recipe is open (drops the prior recipe's detail payload so it
   * cannot leak; the derived detail recomputes to null until the next hydrate). */
  openRecipe(recipeId: string): void {
    if (this.openRecipeId === recipeId) return;
    this.openRecipeId = recipeId;
    this.detailPayloadSubject.next(null);
  }

  /** Drop everything (sign-out), rolling pending ops away. */
  reset(): void {
    this.recipeOps.clearAll();
    this.openRecipeId = null;
    this.budgetId = null;
    this.recipesSubject.next(null);
    this.detailPayloadSubject.next(null);
  }
}

export const recipeStore = RecipeStore.getInstance();
