/**
 * useRecipes: renders from the service's recipes stream, debounce-refetches
 * (fetching active + archived) on a matching SSE signal but not another budget's,
 * wires create / rename / archive / delete to the shared service path, and cleans
 * up on unmount. The service + useApiRequest are mocked so the hook's own logic
 * is what is under test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => {
  let recipesCb: ((v: unknown) => void) | null = null;
  let changedCb: ((v: unknown) => void) | null = null;
  let last: unknown = null;
  return {
    svc: {
      recipes$: {
        subscribe: (cb: (v: unknown) => void) => {
          recipesCb = cb;
          cb(last);
          return {
            unsubscribe: () => {
              recipesCb = null;
            },
          };
        },
      },
      recipesChanged$: {
        subscribe: (cb: (v: unknown) => void) => {
          changedCb = cb;
          return {
            unsubscribe: () => {
              changedCb = null;
            },
          };
        },
      },
      getRecipes: vi.fn(async () => {}),
      createRecipe: vi.fn(async () => ({})),
      updateRecipe: vi.fn(async () => ({})),
      deleteRecipe: vi.fn(async () => {}),
      importFromUrl: vi.fn(async () => ({ id: 'imported' })),
      scanRecipe: vi.fn(async () => ({ id: 'scanned' })),
    },
    pushRecipes: (v: unknown) => {
      last = v;
      recipesCb?.(v);
    },
    emitChanged: (v: unknown) => changedCb?.(v),
    hasChangedSub: () => changedCb !== null,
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
    request: (fn: (o: unknown) => unknown) => fn({ correlationId: 'c' }),
    requestOrThrow: (fn: (o: unknown) => unknown) => fn({ correlationId: 'c' }),
  }),
}));

import { useRecipes } from './useRecipes';

const FIXED = new Date('2026-01-01T00:00:00Z');
const recipe = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  bgt: 'b1',
  title: id,
  arch: false,
  sort: 0,
  ingredientCount: 0,
  cre: FIXED,
  upd: FIXED,
  ver: 1,
  ...over,
});

beforeEach(() => {
  h.reset();
  h.svc.getRecipes.mockClear();
  h.svc.createRecipe.mockClear();
  h.svc.updateRecipe.mockClear();
  h.svc.deleteRecipe.mockClear();
  h.svc.importFromUrl.mockClear();
  h.svc.scanRecipe.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useRecipes', () => {
  it('fetches active + archived on mount and renders the stream', async () => {
    const { result } = renderHook(() => useRecipes('b1'));
    expect(h.svc.getRecipes).toHaveBeenCalledWith('b1', true);

    act(() => h.pushRecipes([recipe('a')]));
    expect(result.current.recipes).toEqual([recipe('a')]);
  });

  it('debounce-refetches on a matching SSE signal', async () => {
    renderHook(() => useRecipes('b1'));
    expect(h.svc.getRecipes).toHaveBeenCalledTimes(1);
    act(() => h.emitChanged('b1'));
    await waitFor(() => expect(h.svc.getRecipes).toHaveBeenCalledTimes(2));
  });

  it('ignores an SSE signal for another budget', async () => {
    renderHook(() => useRecipes('b1'));
    act(() => h.emitChanged('other-budget'));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getRecipes).toHaveBeenCalledTimes(1);
  });

  it('wires create, rename, archive, and delete to the service', async () => {
    const { result } = renderHook(() => useRecipes('b1'));

    await act(async () => {
      await result.current.createRecipe({ title: 'Pancakes' });
    });
    expect(h.svc.createRecipe).toHaveBeenCalledWith(
      'b1',
      { title: 'Pancakes' },
      expect.anything(),
    );

    await act(async () => {
      await result.current.renameRecipe('r1', 'Waffles', 2);
    });
    expect(h.svc.updateRecipe).toHaveBeenCalledWith(
      'b1',
      'r1',
      { title: 'Waffles', ver: 2 },
      expect.anything(),
    );

    await act(async () => {
      await result.current.archiveRecipe('r1', true, 3);
    });
    expect(h.svc.updateRecipe).toHaveBeenCalledWith(
      'b1',
      'r1',
      { arch: true, ver: 3 },
      expect.anything(),
    );

    await act(async () => {
      await result.current.deleteRecipe('r1');
    });
    expect(h.svc.deleteRecipe).toHaveBeenCalledWith(
      'b1',
      'r1',
      expect.anything(),
    );
  });

  it('wires importRecipe to the service (free URL import)', async () => {
    const { result } = renderHook(() => useRecipes('b1'));
    await act(async () => {
      await result.current.importRecipe('https://example.com/r');
    });
    expect(h.svc.importFromUrl).toHaveBeenCalledWith(
      'b1',
      'https://example.com/r',
      expect.anything(),
    );
  });

  it('propagates an importRecipe failure to the caller (so the sheet stays open)', async () => {
    h.svc.importFromUrl.mockRejectedValueOnce(new Error('no_recipe_found'));
    const { result } = renderHook(() => useRecipes('b1'));
    await expect(
      result.current.importRecipe('https://example.com/r'),
    ).rejects.toThrow('no_recipe_found');
  });

  it('wires scanRecipe to the service (premium AI scan)', async () => {
    const { result } = renderHook(() => useRecipes('b1'));
    await act(async () => {
      await result.current.scanRecipe({ imageBase64: 'aW1n' });
    });
    expect(h.svc.scanRecipe).toHaveBeenCalledWith(
      'b1',
      { imageBase64: 'aW1n' },
      expect.anything(),
    );
  });

  it('propagates a scanRecipe failure to the caller (so the page can route a 403/422)', async () => {
    h.svc.scanRecipe.mockRejectedValueOnce(
      new Error('Premium subscription required'),
    );
    const { result } = renderHook(() => useRecipes('b1'));
    await expect(
      result.current.scanRecipe({ imageBase64: 'aW1n' }),
    ).rejects.toThrow('Premium subscription required');
  });

  it('sets an error message when the load fails', async () => {
    h.svc.getRecipes.mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => useRecipes('b1'));
    await waitFor(() => expect(result.current.error).toBe('down'));
  });

  it('unsubscribes on unmount so a later SSE signal does not refetch', async () => {
    const { unmount } = renderHook(() => useRecipes('b1'));
    expect(h.hasChangedSub()).toBe(true);
    unmount();
    expect(h.hasChangedSub()).toBe(false);
    act(() => h.emitChanged('b1'));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getRecipes).toHaveBeenCalledTimes(1);
  });
});
