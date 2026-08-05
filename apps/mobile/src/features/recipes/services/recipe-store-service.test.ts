/**
 * RecipeStore + RecipeApiService (D15, plan section 11.1). The recipe analog of
 * `optimistic-refetch-race.test.ts`: same guarantee, same failure mode - a
 * committed optimistic change must survive a STALE refetch (a pre-commit server
 * snapshot from a bootstrap / reconnect / collaborator refresh) and be reverted
 * ONLY when the HTTP request itself fails.
 *
 * Drives the REAL optimistic paths + the REAL reconcile primitive; only ApiClient,
 * the SSE transport, and the reconnect signal are mocked, so mutations "commit"
 * without a network. Also covers the reads, the SSE -> refetch signal routing,
 * and the detail-store reconciliation.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  sseHandlers: new Map<string, (e: unknown) => void>(),
  reconnectCbs: [] as Array<() => void>,
  emitReconnect: () => h.reconnectCbs.forEach((cb) => cb()),
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: h.mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: vi.fn((type: string, cb: (e: unknown) => void) => {
      h.sseHandlers.set(type, cb);
      return () => {};
    }),
  },
}));
vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      sseReconnected$: {
        subscribe: (cb: () => void) => {
          h.reconnectCbs.push(cb);
          return { unsubscribe: () => {} };
        },
      },
    }),
  },
}));

import { RecipeStore } from './RecipeStore';
import { RecipeApiService } from './RecipeApiService';
import type {
  Recipe,
  RecipeDetail,
} from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';

function recipe(id: string, over: Partial<Recipe> = {}): Recipe {
  return {
    id,
    bgt: BUDGET,
    title: id,
    arch: false,
    sort: 0,
    ingredientCount: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    ...over,
  };
}

function detail(id: string): RecipeDetail {
  return {
    recipe: recipe(id),
    images: [],
    ingredients: [],
    cost: {
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      approxCount: 0,
      cur: 'USD',
    },
  };
}

function ids(store: RecipeStore): string[] {
  return (store.currentRecipes ?? []).map((r) => r.id);
}
function titleOf(store: RecipeStore, id: string): string | undefined {
  return (store.currentRecipes ?? []).find((r) => r.id === id)?.title;
}

describe('RecipeStore + RecipeApiService', () => {
  let store: RecipeStore;
  let svc: RecipeApiService;

  beforeEach(() => {
    (RecipeStore as unknown as { instance?: RecipeStore }).instance = undefined;
    (RecipeApiService as unknown as { instance?: RecipeApiService }).instance =
      undefined;
    h.sseHandlers.clear();
    h.reconnectCbs.length = 0;
    h.mockRequest.mockReset();
    h.mockRequest.mockResolvedValue({ success: true });

    svc = RecipeApiService.getInstance();
    store = RecipeStore.getInstance();
    store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('D15 refetch-reconciliation guard', () => {
    it('a stale refetch must not resurrect an optimistically-deleted recipe', async () => {
      await svc.deleteRecipe(BUDGET, 'a');
      expect(ids(store)).toEqual(['b']);

      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]); // pre-delete snapshot
      expect(ids(store)).toEqual(['b']);
    });

    it('respects the server once it reflects the delete (guard self-clears)', async () => {
      await svc.deleteRecipe(BUDGET, 'a');
      store.hydrateRecipes(BUDGET, [recipe('b')]); // server caught up
      expect(ids(store)).toEqual(['b']);

      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]); // now respected
      expect(ids(store)).toEqual(['a', 'b']);
    });

    it('a failed delete rolls back and stops protecting', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('boom'));
      await expect(svc.deleteRecipe(BUDGET, 'a')).rejects.toThrow('boom');
      expect(ids(store)).toEqual(['a', 'b']);

      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]);
      expect(ids(store)).toEqual(['a', 'b']);
    });

    it('an optimistic create survives a stale refetch that predates it', async () => {
      h.mockRequest.mockResolvedValueOnce(recipe('real-1', { title: 'Soup' }));
      await svc.createRecipe(BUDGET, { title: 'Soup' });
      expect(ids(store)).toContain('real-1');

      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]); // missing the new one
      expect(ids(store)).toContain('real-1');

      store.hydrateRecipes(BUDGET, [
        recipe('a'),
        recipe('b'),
        recipe('real-1', { title: 'Soup' }),
      ]);
      expect(ids(store)).toEqual(['a', 'b', 'real-1']);
    });

    it('a failed create rolls back the optimistic row and re-throws', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('add failed'));
      await expect(svc.createRecipe(BUDGET, { title: 'Soup' })).rejects.toThrow(
        'add failed',
      );
      expect(ids(store)).toEqual(['a', 'b']);
    });

    it('an optimistic rename survives a stale refetch', async () => {
      h.mockRequest.mockResolvedValueOnce(recipe('a', { title: 'Renamed' }));
      await svc.updateRecipe(BUDGET, 'a', { title: 'Renamed' });
      expect(titleOf(store, 'a')).toBe('Renamed');

      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]); // stale title 'a'
      expect(titleOf(store, 'a')).toBe('Renamed');
    });

    it('a failed rename rolls back', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('nope'));
      await expect(
        svc.updateRecipe(BUDGET, 'a', { title: 'Renamed' }),
      ).rejects.toThrow('nope');
      expect(titleOf(store, 'a')).toBe('a');
    });

    it('stops protecting after the TTL so the server wins', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-06-20T00:00:00Z'));
      await svc.deleteRecipe(BUDGET, 'a');
      expect(ids(store)).toEqual(['b']);

      vi.advanceTimersByTime(16_000); // past OPTIMISTIC_OP_TTL_MS (15s)
      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b')]);
      expect(ids(store)).toEqual(['a', 'b']);
    });

    // Regression: a detail refetch upserts the open recipe via reconcileOne (its
    // OWN op only); it must never touch another recipe's pending op (the
    // 2026-06-20 stale-clobber: reconciling the shared registry against a
    // single-recipe snapshot cleared every other recipe's op). One pending op for
    // X while hydrating Y's detail.
    it('a detail refetch for one recipe must NOT resurrect a committed delete of another', async () => {
      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b'), recipe('c')]);
      store.openRecipe('c');
      await svc.deleteRecipe(BUDGET, 'b'); // committed delete of 'b'
      expect(ids(store)).toEqual(['a', 'c']);

      store.hydrateDetail(BUDGET, detail('c')); // routine detail refetch for 'c'
      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b'), recipe('c')]); // stale list
      expect(ids(store)).toEqual(['a', 'c']); // 'b' stays deleted
    });

    it('a detail refetch for one recipe must NOT revert a committed rename of another', async () => {
      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b'), recipe('c')]);
      store.openRecipe('c');
      h.mockRequest.mockResolvedValueOnce(recipe('b', { title: 'Renamed-B' }));
      await svc.updateRecipe(BUDGET, 'b', { title: 'Renamed-B' });
      expect(titleOf(store, 'b')).toBe('Renamed-B');

      store.hydrateDetail(BUDGET, detail('c')); // detail refetch for 'c'
      store.hydrateRecipes(BUDGET, [recipe('a'), recipe('b'), recipe('c')]); // stale title 'b'
      expect(titleOf(store, 'b')).toBe('Renamed-B'); // rename survives
    });
  });

  describe('reads + sync signals', () => {
    it('getRecipes hydrates the reconciled store', async () => {
      h.mockRequest.mockResolvedValueOnce({ recipes: [recipe('x')] });
      const out = await svc.getRecipes(BUDGET);
      expect(out.map((r) => r.id)).toEqual(['x']);
      expect(ids(store)).toEqual(['x']);
    });

    it('getDetail hydrates the open recipe detail', async () => {
      store.openRecipe('a');
      h.mockRequest.mockResolvedValueOnce(detail('a'));
      await svc.getDetail(BUDGET, 'a');
      expect(store.currentDetail?.recipe.id).toBe('a');
    });

    it('searchRecipes returns a transient result without storing it', async () => {
      h.mockRequest.mockResolvedValueOnce({ recipes: [recipe('found')] });
      const out = await svc.searchRecipes(BUDGET, 'fo');
      expect(out.map((r) => r.id)).toEqual(['found']);
      expect(ids(store)).toEqual(['a', 'b']); // store untouched
    });

    it('importFromUrl POSTs the url, then hydrates the list with the new recipe', async () => {
      // 1st call = the import POST (returns the created header); 2nd = getRecipes.
      h.mockRequest
        .mockResolvedValueOnce(recipe('imported', { title: 'Pancakes' }))
        .mockResolvedValueOnce({
          recipes: [recipe('a'), recipe('b'), recipe('imported')],
        });
      const out = await svc.importFromUrl(BUDGET, 'https://example.com/r');

      expect(out.id).toBe('imported');
      // The import hit the dedicated endpoint with the url body.
      expect(h.mockRequest).toHaveBeenNthCalledWith(
        1,
        'POST',
        `/api/budgets/${BUDGET}/recipes/import-url`,
        { url: 'https://example.com/r' },
        expect.anything(),
      );
      // The follow-up refresh hydrated the store, so the imported recipe shows.
      expect(ids(store)).toContain('imported');
    });

    it('importFromUrl re-throws an HTTP failure (no swallow) and does not refetch', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('no_recipe_found'));
      await expect(
        svc.importFromUrl(BUDGET, 'https://example.com/r'),
      ).rejects.toThrow('no_recipe_found');
      // Only the failed POST ran; the list refresh is skipped on failure.
      expect(h.mockRequest).toHaveBeenCalledTimes(1);
      expect(ids(store)).toEqual(['a', 'b']); // store untouched
    });

    it('importFromUrl still returns the created recipe if the follow-up refresh fails', async () => {
      h.mockRequest
        .mockResolvedValueOnce(recipe('imported', { title: 'Soup' }))
        .mockRejectedValueOnce(new Error('refresh down'));
      // The refresh is a non-fatal backstop (SSE + the hook refetch cover it).
      const out = await svc.importFromUrl(BUDGET, 'https://example.com/r');
      expect(out.id).toBe('imported');
    });

    it('scanRecipe POSTs an image to /scan, then hydrates the list with the new recipe', async () => {
      // 1st call = the scan POST (returns the created header); 2nd = getRecipes.
      h.mockRequest
        .mockResolvedValueOnce(recipe('scanned', { title: 'Cookies' }))
        .mockResolvedValueOnce({
          recipes: [recipe('a'), recipe('b'), recipe('scanned')],
        });
      const out = await svc.scanRecipe(BUDGET, { imageBase64: 'aW1n' });

      expect(out.id).toBe('scanned');
      // The scan hit the dedicated endpoint with the image body (no PDF).
      expect(h.mockRequest).toHaveBeenNthCalledWith(
        1,
        'POST',
        `/api/budgets/${BUDGET}/recipes/scan`,
        { imageBase64: 'aW1n' },
        expect.anything(),
      );
      // The follow-up refresh hydrated the store, so the scanned recipe shows.
      expect(ids(store)).toContain('scanned');
    });

    it('scanRecipe sends the PDF body when a pdfBase64 is provided', async () => {
      h.mockRequest
        .mockResolvedValueOnce(recipe('scanned'))
        .mockResolvedValueOnce({ recipes: [recipe('a'), recipe('scanned')] });
      await svc.scanRecipe(BUDGET, { pdfBase64: 'cGRm' });
      expect(h.mockRequest).toHaveBeenNthCalledWith(
        1,
        'POST',
        `/api/budgets/${BUDGET}/recipes/scan`,
        { pdfBase64: 'cGRm' },
        expect.anything(),
      );
    });

    it('scanRecipe re-throws an HTTP failure (no swallow) and does not refetch', async () => {
      // A premium 403 (lapsed) or a 422/429 propagates so the page can route it.
      h.mockRequest.mockRejectedValueOnce(
        new Error('Premium subscription required'),
      );
      await expect(
        svc.scanRecipe(BUDGET, { imageBase64: 'aW1n' }),
      ).rejects.toThrow('Premium subscription required');
      // Only the failed POST ran; the list refresh is skipped on failure.
      expect(h.mockRequest).toHaveBeenCalledTimes(1);
      expect(ids(store)).toEqual(['a', 'b']); // store untouched
    });

    it('scanRecipe still returns the created recipe if the follow-up refresh fails', async () => {
      h.mockRequest
        .mockResolvedValueOnce(recipe('scanned'))
        .mockRejectedValueOnce(new Error('refresh down'));
      const out = await svc.scanRecipe(BUDGET, { imageBase64: 'aW1n' });
      expect(out.id).toBe('scanned');
    });

    it('replaceIngredients returns the saved ingredients', async () => {
      h.mockRequest.mockResolvedValueOnce({
        ingredients: [{ id: 'i1', nm: 'milk' }],
      });
      const out = await svc.replaceIngredients(BUDGET, 'a', [{ nm: 'milk' }]);
      expect(out[0].nm).toBe('milk');
    });

    it('openRecipe (service) marks the open recipe in the store', () => {
      svc.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('b')); // 'b' is not the open recipe
      expect(store.currentDetail).toBeNull(); // ignored -> openRecipe took effect
    });

    it('a recipe SSE event emits a recipesChanged signal (+ detail for the open one)', () => {
      store.openRecipe('a');
      let recipesSig: string | null | undefined;
      let detailSig: { recipeId: string } | null | undefined;
      svc.recipesChanged$.subscribe((s) => (recipesSig = s));
      svc.detailChanged$.subscribe((s) => (detailSig = s));

      h.sseHandlers.get('recipe')!({ budgetId: BUDGET, entityId: 'a' });
      expect(recipesSig).toBe(BUDGET);
      expect(detailSig).toEqual({ budgetId: BUDGET, recipeId: 'a' });
    });

    it('a recipe SSE event for a non-open recipe does not emit a detail signal', () => {
      store.openRecipe('a');
      let detailSig: unknown = 'unset';
      svc.detailChanged$.subscribe((s) => (detailSig = s));
      h.sseHandlers.get('recipe')!({ budgetId: BUDGET, entityId: 'other' });
      expect(detailSig).toBe('unset');
    });

    it('an SSE reconnect invalidates both views (null signals)', () => {
      let recipesSig: string | null | undefined = 'unset' as never;
      let detailSig: unknown = 'unset';
      svc.recipesChanged$.subscribe((s) => (recipesSig = s));
      svc.detailChanged$.subscribe((s) => (detailSig = s));
      h.emitReconnect();
      expect(recipesSig).toBeNull();
      expect(detailSig).toBeNull();
    });
  });

  describe('detail store reconciliation', () => {
    it('ignores a detail snapshot for a non-open recipe', () => {
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('b')); // not the open recipe
      expect(store.currentDetail).toBeNull();
    });

    it('reflects a pending optimistic rename in the detail header', () => {
      store.optimisticPatchRecipe('a', { title: 'Renamed' });
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('a')); // server still says title 'a'
      expect(store.currentDetail?.recipe.title).toBe('Renamed');
    });

    it('patching a loaded recipe updates the open detail header, restored on rollback', () => {
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('a'));
      expect(store.currentDetail?.recipe.title).toBe('a');

      const rollback = store.optimisticPatchRecipe('a', { title: 'Renamed' });
      expect(store.currentDetail?.recipe.title).toBe('Renamed');

      rollback();
      expect(store.currentDetail?.recipe.title).toBe('a');
    });

    it('hydrateDetail yields a null detail when the recipe was optimistically deleted', () => {
      store.openRecipe('a');
      store.optimisticDeleteRecipe('a'); // registers an absent op
      // A late detail snapshot for the deleted recipe must not resurrect it.
      store.hydrateDetail(BUDGET, detail('a'));
      expect(store.currentDetail).toBeNull();
    });

    it('nulls the open detail when its recipe is optimistically deleted', () => {
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('a'));
      expect(store.currentDetail).not.toBeNull();
      store.optimisticDeleteRecipe('a');
      expect(store.currentDetail).toBeNull();
    });

    it('reset clears recipes + detail', () => {
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('a'));
      store.reset();
      expect(store.currentRecipes).toBeNull();
      expect(store.currentDetail).toBeNull();
    });
  });

  describe('derived detail selector (single source of truth)', () => {
    it('detail$ composes the header from the cache + payload, and re-derives on an optimistic rename', () => {
      store.openRecipe('a');
      const seen: Array<RecipeDetail | null> = [];
      const sub = store.detail$.subscribe((d) => seen.push(d));

      store.hydrateDetail(BUDGET, detail('a'));
      expect(seen.at(-1)?.recipe.title).toBe('a');

      // The header lives only in the cache, so patching it re-derives the detail
      // with no second copy to hand-sync.
      store.optimisticPatchRecipe('a', { title: 'Renamed' });
      expect(seen.at(-1)?.recipe.title).toBe('Renamed');
      sub.unsubscribe();
    });

    it('detail$ does not re-emit when a recipes change leaves the open recipe untouched', () => {
      store.openRecipe('a');
      store.hydrateDetail(BUDGET, detail('a'));
      const seen: Array<RecipeDetail | null> = [];
      const sub = store.detail$.subscribe((d) => seen.push(d));
      seen.length = 0; // drop the replayed current value

      store.optimisticPatchRecipe('b', { title: 'B2' }); // a DIFFERENT recipe
      expect(seen).toEqual([]); // distinctUntilChanged collapses the no-op
      sub.unsubscribe();
    });

    it('hydrateDetail upserts the header into the one cache (deep-link to an unlisted recipe)', () => {
      store.openRecipe('z');
      store.hydrateDetail(BUDGET, detail('z')); // 'z' was not in the loaded list
      expect(ids(store)).toContain('z'); // added to the single source of truth
      expect(store.currentDetail?.recipe.id).toBe('z');
    });
  });
});
