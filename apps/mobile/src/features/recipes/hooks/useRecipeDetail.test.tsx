/**
 * useRecipeDetail: opens the recipe + loads its priced detail on mount, renders
 * from the service's detail stream (ignoring a stray emit for another recipe),
 * debounce-refetches on a matching SSE signal, and on save updates the header
 * (carrying the loaded version) AND replaces the ingredients before refetching
 * the recomputed cost. The service + useApiRequest are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => {
  let detailCb: ((v: unknown) => void) | null = null;
  let changedCb: ((v: unknown) => void) | null = null;
  let last: unknown = null;
  return {
    svc: {
      detail$: {
        subscribe: (cb: (v: unknown) => void) => {
          detailCb = cb;
          cb(last);
          return {
            unsubscribe: () => {
              detailCb = null;
            },
          };
        },
      },
      detailChanged$: {
        subscribe: (cb: (v: unknown) => void) => {
          changedCb = cb;
          return {
            unsubscribe: () => {
              changedCb = null;
            },
          };
        },
      },
      openRecipe: vi.fn(),
      getDetail: vi.fn(async () => {}),
      updateRecipe: vi.fn(async () => ({})),
      replaceIngredients: vi.fn(async () => []),
      deleteRecipe: vi.fn(async () => {}),
    },
    pushDetail: (v: unknown) => {
      last = v;
      detailCb?.(v);
    },
    emitChanged: (v: unknown) => changedCb?.(v),
    hasChangedSub: () => changedCb !== null,
    lastOpts: undefined as unknown,
    reset: () => {
      last = null;
    },
  };
});

vi.mock('../services/RecipeApiService', () => ({
  recipeApiService: h.svc,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: (fn: (o: unknown) => unknown, opts: unknown) => {
      h.lastOpts = opts;
      return fn({ correlationId: 'c' });
    },
    requestOrThrow: (fn: (o: unknown) => unknown, opts: unknown) => {
      h.lastOpts = opts;
      return fn({ correlationId: 'c' });
    },
  }),
}));

import { useRecipeDetail } from './useRecipeDetail';

const detail = (recipeId: string) => ({
  recipe: {
    id: recipeId,
    bgt: 'b1',
    title: recipeId,
    arch: false,
    sort: 0,
    ver: 1,
  },
  ingredients: [],
  cost: {
    total: 0,
    pricedCount: 0,
    unpricedCount: 0,
    approxCount: 0,
    cur: 'USD',
  },
});

beforeEach(() => {
  h.reset();
  h.svc.openRecipe.mockClear();
  h.svc.getDetail.mockClear();
  h.svc.updateRecipe.mockClear();
  h.svc.replaceIngredients.mockClear();
  h.svc.deleteRecipe.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useRecipeDetail', () => {
  it('opens the recipe and loads the detail on mount, rendering the stream', async () => {
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    expect(h.svc.openRecipe).toHaveBeenCalledWith('r1');
    expect(h.svc.getDetail).toHaveBeenCalledWith('b1', 'r1');

    act(() => h.pushDetail(detail('r1')));
    expect(result.current.detail?.recipe.id).toBe('r1');
  });

  it('ignores a detail emit for another recipe', async () => {
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    act(() => h.pushDetail(detail('other')));
    expect(result.current.detail).toBeNull();
  });

  it('debounce-refetches on a matching SSE signal, not on another recipe', async () => {
    renderHook(() => useRecipeDetail('b1', 'r1'));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1);

    act(() => h.emitChanged({ budgetId: 'b1', recipeId: 'other' }));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1); // ignored

    act(() => h.emitChanged({ budgetId: 'b1', recipeId: 'r1' }));
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('save updates the header with the version and replaces the ingredients', async () => {
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    await act(async () => {
      await result.current.saveRecipe(
        { title: 'New', serv: 4 },
        [{ nm: 'milk', qty: 2 }],
        7,
      );
    });
    expect(h.svc.updateRecipe).toHaveBeenCalledWith(
      'b1',
      'r1',
      { title: 'New', serv: 4, ver: 7 },
      expect.anything(),
    );
    expect(h.svc.replaceIngredients).toHaveBeenCalledWith(
      'b1',
      'r1',
      [{ nm: 'milk', qty: 2 }],
      expect.anything(),
    );
  });

  it('wires delete to the service', async () => {
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    await act(async () => {
      await result.current.deleteRecipe();
    });
    expect(h.svc.deleteRecipe).toHaveBeenCalledWith(
      'b1',
      'r1',
      expect.anything(),
    );
  });

  it('sets an error message when the load fails', async () => {
    h.svc.getDetail.mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    await waitFor(() => expect(result.current.error).toBe('down'));
  });

  it('a version conflict during save triggers a refetch', async () => {
    const { result } = renderHook(() => useRecipeDetail('b1', 'r1'));
    await act(async () => {
      await result.current.saveRecipe({ title: 'X' }, [], 1);
    });
    h.svc.getDetail.mockClear();
    act(() =>
      (h.lastOpts as { onVersionConflict?: () => void }).onVersionConflict?.(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalled());
  });

  it('unsubscribes on unmount so a later SSE signal does not refetch', async () => {
    const { unmount } = renderHook(() => useRecipeDetail('b1', 'r1'));
    expect(h.hasChangedSub()).toBe(true);
    unmount();
    expect(h.hasChangedSub()).toBe(false);
    act(() => h.emitChanged({ budgetId: 'b1', recipeId: 'r1' }));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1);
  });
});
