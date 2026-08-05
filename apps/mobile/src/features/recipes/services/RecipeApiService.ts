/**
 * RecipeApiService - recipe CRUD + cost detail + live sync (shopping-list +
 * recipes plan, sections 10, 11, 11.1; D15). The recipe analog of
 * `ShoppingListApiService`.
 *
 * The HTTP + SSE layer over `RecipeStore`. Every list mutation is
 * HTTP-authoritative (D15): it applies the optimistic change through the store
 * (registering a reconciliation op), calls the API, and on HTTP FAILURE rolls
 * back and RE-THROWS - it never swallows an error. On success the optimistic op
 * stays registered until a refetch confirms the server reflects it, so a slow /
 * missed / absent SSE echo can never revert a committed change.
 *
 * Recipe INGREDIENTS are replaced wholesale and re-priced server-side (D8/D13),
 * so `replaceIngredients` is a plain HTTP-authoritative PUT; the caller refetches
 * the detail for the recomputed cost (the SSE payload carries no price). A
 * `recipe` SSE event (or an SSE reconnect) emits a `recipesChanged$` /
 * `detailChanged$` signal that the hooks debounce-refetch. All refetch sinks land
 * in the store's reconciling `hydrate*` methods, never a raw setter.
 */

import { Subject } from 'rxjs';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { generateCorrelationId } from '@eb-app/sse-client';
import type {
  UploadRecipeImageResult,
  Recipe,
  RecipeSummary,
  RecipeDetail,
  RecipeIngredient,
  CreateRecipe,
  UpdateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import { RecipeStore } from './RecipeStore';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

/** Which recipe's detail to refetch (null = refetch the open one, e.g. on an
 * SSE reconnect where the recipe is unknown). */
export interface RecipeDetailChangedSignal {
  budgetId: string;
  recipeId: string;
}

export class RecipeApiService {
  /** Object URLs for photo bytes, keyed by budget/recipe/image/variant. */
  private photoObjectUrls = new Map<string, string>();

  private static instance: RecipeApiService;

  private apiClient = ApiClient.getInstance();
  private store = RecipeStore.getInstance();

  private recipesChangedSubject = new Subject<string | null>();
  private detailChangedSubject =
    new Subject<RecipeDetailChangedSignal | null>();

  /** Fires the budgetId whose recipes changed (null = reconnect: refetch anyway). */
  public readonly recipesChanged$ = this.recipesChangedSubject.asObservable();
  /** Fires the recipe whose detail changed (null = reconnect: refetch the open one). */
  public readonly detailChanged$ = this.detailChangedSubject.asObservable();

  public readonly recipes$ = this.store.recipes$;
  public readonly detail$ = this.store.detail$;

  /** Mark which recipe the detail view is showing. */
  openRecipe(recipeId: string): void {
    this.store.openRecipe(recipeId);
  }

  protected constructor() {
    // A reconnect may have missed events: invalidate both views. The reconciler
    // in the store protects any still-pending optimistic op across the refetch.
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      this.recipesChangedSubject.next(null);
      this.detailChangedSubject.next(null);
    });

    dataSyncSSE.subscribe('recipe', (event) =>
      this.handleRecipeEvent(
        event as { budgetId: string; entityId: string; data: RecipeSummary },
      ),
    );
  }

  static getInstance(): RecipeApiService {
    if (!RecipeApiService.instance) {
      RecipeApiService.instance = new RecipeApiService();
    }
    return RecipeApiService.instance;
  }

  // ============= SSE -> refetch signals =============

  private handleRecipeEvent(event: {
    budgetId: string;
    entityId: string;
  }): void {
    this.recipesChangedSubject.next(event.budgetId);
    // A change to the OPEN recipe (rename, ingredient replace) also refreshes
    // its priced detail.
    if (this.store.openRecipeIdValue === event.entityId) {
      this.detailChangedSubject.next({
        budgetId: event.budgetId,
        recipeId: event.entityId,
      });
    }
  }

  // ============= reads (hydrate the store, reconciled) =============

  async getRecipes(
    budgetId: string,
    includeArchived = false,
  ): Promise<Recipe[]> {
    const { recipes } = await this.apiClient.request<{ recipes: Recipe[] }>(
      'GET',
      `/api/budgets/${budgetId}/recipes${includeArchived ? '?archived=true' : ''}`,
    );
    this.store.hydrateRecipes(budgetId, recipes);
    return recipes;
  }

  async getDetail(budgetId: string, recipeId: string): Promise<RecipeDetail> {
    const detail = await this.apiClient.request<RecipeDetail>(
      'GET',
      `/api/budgets/${budgetId}/recipes/${recipeId}`,
    );
    this.store.hydrateDetail(budgetId, detail);
    return detail;
  }

  /** Search the budget's recipes (on-demand, not stored: a transient result). */
  async searchRecipes(budgetId: string, query: string): Promise<Recipe[]> {
    const { recipes } = await this.apiClient.request<{ recipes: Recipe[] }>(
      'GET',
      `/api/budgets/${budgetId}/recipes/search?q=${encodeURIComponent(query)}`,
    );
    return recipes;
  }

  // ============= recipe mutations (optimistic, HTTP-authoritative) =============

  async createRecipe(
    budgetId: string,
    input: CreateRecipe,
    opts?: ApiCallOptions,
  ): Promise<Recipe> {
    const tempId = `temp-${opts?.correlationId ?? generateCorrelationId()}`;
    const rollback = this.store.optimisticAddRecipe(
      this.makeTempRecipe(tempId, budgetId, input),
    );
    try {
      const real = await this.apiClient.request<Recipe>(
        'POST',
        `/api/budgets/${budgetId}/recipes`,
        input,
        { correlationId: opts?.correlationId },
      );
      this.store.confirmAddRecipe(tempId, real);
      return real;
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async updateRecipe(
    budgetId: string,
    recipeId: string,
    patch: UpdateRecipe,
    opts?: ApiCallOptions,
  ): Promise<Recipe> {
    const rollback = this.store.optimisticPatchRecipe(
      recipeId,
      pickRecipePatch(patch),
    );
    try {
      return await this.apiClient.request<Recipe>(
        'PUT',
        `/api/budgets/${budgetId}/recipes/${recipeId}`,
        patch,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  async deleteRecipe(
    budgetId: string,
    recipeId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const rollback = this.store.optimisticDeleteRecipe(recipeId);
    try {
      await this.apiClient.request(
        'DELETE',
        `/api/budgets/${budgetId}/recipes/${recipeId}`,
        undefined,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  /**
   * Import a recipe from a URL (FREE; plan section 8.5, D10). The server fetches
   * the page, parses its embedded schema.org/Recipe JSON-LD deterministically
   * (no AI), and CREATES the recipe + ingredients server-side, returning the new
   * header. There is no optimistic placeholder: the parsed title/ingredients are
   * server-derived (we cannot know them before the fetch), so this is a plain
   * HTTP-authoritative POST. On success we hydrate the list through the
   * reconciling `getRecipes` (never a raw setter) so the imported recipe appears
   * and survives a concurrent refetch (D15); on HTTP failure we re-throw (no
   * swallow) so the caller surfaces the server's "couldn't read this page" /
   * rate-limit / bad-URL message.
   */
  async importFromUrl(
    budgetId: string,
    url: string,
    opts?: ApiCallOptions,
  ): Promise<Recipe> {
    const created = await this.apiClient.request<Recipe>(
      'POST',
      `/api/budgets/${budgetId}/recipes/import-url`,
      { url },
      { correlationId: opts?.correlationId },
    );
    // The server created it directly (no optimistic op to confirm); refresh the
    // list so the new recipe shows immediately, reconciled against any pending
    // optimistic ops. Failure of this follow-up read is non-fatal (the SSE
    // `recipe` event + the hook's debounce-refetch are the backstop).
    await this.getRecipes(budgetId, true).catch(() => {});
    return created;
  }

  /**
   * Scan a recipe from a photo / screenshot / scanned PDF (PREMIUM, AI; plan
   * section 8.5, D4/D7). The ONE AI-costed ingestion path. The server runs the
   * tracked Gemini call (`requirePremium` -> free users get a 403; the scan draws
   * the unified monthly AI budget) and CREATES the recipe + ingredients
   * server-side, returning the new header. Like `importFromUrl`, the parsed
   * title/ingredients are server-derived, so there is no optimistic placeholder -
   * a plain HTTP-authoritative POST. On success we hydrate the list through the
   * reconciling `getRecipes` (never a raw setter) so the scanned recipe appears
   * and survives a concurrent refetch (D15); on HTTP failure we re-throw (no
   * swallow) so the caller surfaces the server's "couldn't read this" /
   * premium-required / rate-limit / AI-budget message.
   */
  async scanRecipe(
    budgetId: string,
    source: { imageBase64?: string; pdfBase64?: string },
    opts?: ApiCallOptions,
  ): Promise<Recipe> {
    const created = await this.apiClient.request<Recipe>(
      'POST',
      `/api/budgets/${budgetId}/recipes/scan`,
      source.pdfBase64
        ? { pdfBase64: source.pdfBase64 }
        : { imageBase64: source.imageBase64 },
      { correlationId: opts?.correlationId },
    );
    // The server created it directly (no optimistic op to confirm); refresh the
    // list so the new recipe shows immediately, reconciled against any pending
    // optimistic ops. The follow-up read failing is non-fatal (the SSE `recipe`
    // event + the hook's debounce-refetch are the backstop).
    await this.getRecipes(budgetId, true).catch(() => {});
    return created;
  }

  /**
   * Replace ALL of a recipe's ingredients in one PUT (the recipe carries one
   * version that bumps on the replace). HTTP-authoritative: the caller refetches
   * the detail for the recomputed cost. Returns the stored ingredients.
   */
  async replaceIngredients(
    budgetId: string,
    recipeId: string,
    ingredients: RecipeIngredientInput[],
    opts?: ApiCallOptions,
  ): Promise<RecipeIngredient[]> {
    const { ingredients: saved } = await this.apiClient.request<{
      ingredients: RecipeIngredient[];
    }>(
      'PUT',
      `/api/budgets/${budgetId}/recipes/${recipeId}/ingredients`,
      { ingredients },
      { correlationId: opts?.correlationId },
    );
    return saved;
  }

  // ============= photos (recipe photos plan, P.7) =============

  /**
   * Upload a photo.
   *
   * NOT optimistic. Every other recipe mutation shows instantly, but a photo
   * has to be processed and moderated server-side before it exists, and an
   * optimistic thumbnail would show the user a picture that is then withdrawn
   * when moderation refuses it. The caller shows a spinner instead.
   *
   * A refusal RESOLVES with `accepted: false`; it does not throw. Only a real
   * failure (network, 500) rejects.
   */
  async uploadImage(
    budgetId: string,
    recipeId: string,
    imageBase64: string,
    mimeType: string,
    opts?: ApiCallOptions,
  ): Promise<UploadRecipeImageResult> {
    return this.apiClient.request<UploadRecipeImageResult>(
      'POST',
      `/api/budgets/${budgetId}/recipes/${recipeId}/images`,
      { imageBase64, mimeType },
      { correlationId: opts?.correlationId },
    );
  }

  async deleteImage(
    budgetId: string,
    recipeId: string,
    imageId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'DELETE',
      `/api/budgets/${budgetId}/recipes/${recipeId}/images/${imageId}`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  async setPrimaryImage(
    budgetId: string,
    recipeId: string,
    imageId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    await this.apiClient.request(
      'PUT',
      `/api/budgets/${budgetId}/recipes/${recipeId}/images/${imageId}/primary`,
      undefined,
      { correlationId: opts?.correlationId },
    );
  }

  /**
   * URL for a photo's bytes.
   *
   * Built from ids, never from anything the payload carries: the row has no
   * path field precisely so that a tampered payload cannot steer the reader at
   * another object.
   */
  imageUrl(
    budgetId: string,
    recipeId: string,
    imageId: string,
    variant: 'image' | 'thumb',
  ): string {
    return `/api/budgets/${budgetId}/recipes/${recipeId}/images/${imageId}/${variant}`;
  }

  /**
   * A displayable URL for a photo's bytes.
   *
   * THE PATH ABOVE CANNOT GO STRAIGHT INTO AN `<img src>`. That route is
   * `requireAuth` plus `requireBudgetAccess`, and a browser image request
   * carries no bearer token, so it 401s and the gallery renders broken images
   * for everyone. The bytes have to be fetched with the token and handed to the
   * element as an object URL, which is exactly what the receipt viewer does
   * (`ReceiptApiService.getImageUrl`).
   *
   * Cached per photo: an image object is immutable at its id (a replacement is a
   * new id), so a second read of the same gallery never refetches. Null on any
   * failure, so a caller can leave that photo out rather than show a broken one.
   */
  async imageObjectUrl(
    budgetId: string,
    recipeId: string,
    imageId: string,
    variant: 'image' | 'thumb',
  ): Promise<string | null> {
    const key = `${budgetId}:${recipeId}:${imageId}:${variant}`;
    const cached = this.photoObjectUrls.get(key);
    if (cached) return cached;
    try {
      const response = await fetchWithAuth(
        this.imageUrl(budgetId, recipeId, imageId, variant),
        { method: 'GET' },
      );
      if (!response.ok) return null;
      const url = URL.createObjectURL(await response.blob());
      this.photoObjectUrls.set(key, url);
      return url;
    } catch {
      return null;
    }
  }

  // ============= temp builder (optimistic placeholder) =============

  private nextRecipeSort(): number {
    const recipes = this.store.currentRecipes ?? [];
    return recipes.reduce((m, r) => Math.max(m, r.sort), 0) + 1;
  }

  private makeTempRecipe(
    id: string,
    budgetId: string,
    input: CreateRecipe,
  ): Recipe {
    return {
      id,
      bgt: budgetId,
      title: input.title,
      ...(input.instr && { instr: input.instr }),
      ...(input.serv !== undefined && { serv: input.serv }),
      ...(input.prep !== undefined && { prep: input.prep }),
      ...(input.cook !== undefined && { cook: input.cook }),
      ...(input.srcUrl && { srcUrl: input.srcUrl }),
      arch: false,
      sort: this.nextRecipeSort(),
      ingredientCount: 0,
      cre: new Date(),
      upd: new Date(),
      ver: 1,
    };
  }
}

/** The recipe-header fields a patch changes that the list shows instantly
 * (rename / archive / reorder). Servings/instructions/time edits flow through
 * the editor, which refetches the priced detail. */
function pickRecipePatch(patch: UpdateRecipe): Partial<Recipe> {
  const out: Partial<Recipe> = {};
  if (patch.title !== undefined) out.title = patch.title;
  if (patch.arch !== undefined) out.arch = patch.arch;
  if (patch.sort !== undefined) out.sort = patch.sort;
  return out;
}

export const recipeApiService = RecipeApiService.getInstance();
