/**
 * useRecipePhotoUrls (recipe photos plan, P.10).
 *
 * Exists because of a shipped bug: the gallery put the authenticated serve path
 * straight into an `<img src>`, which carries no bearer token, so every recipe
 * photo rendered broken for every user. Nothing caught it because every gallery
 * test stubs `imageUrl`. These tests pin the fix at the seam where it belongs.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ imageObjectUrl: vi.fn() }));
vi.mock('../services/RecipeApiService', () => ({
  recipeApiService: { imageObjectUrl: h.imageObjectUrl },
}));

import { useRecipePhotoUrls } from './useRecipePhotoUrls';

beforeEach(() => {
  vi.clearAllMocks();
  h.imageObjectUrl.mockImplementation(async (_b, _r, id) => `blob:${id}`);
});

describe('useRecipePhotoUrls', () => {
  it('resolves every photo to an object URL and reports ready', async () => {
    const { result } = renderHook(() =>
      useRecipePhotoUrls('b1', 'r1', ['a', 'b']),
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.urls).toEqual({ a: 'blob:a', b: 'blob:b' });
  });

  it('asks for the FULL-SIZE variant, not the thumbnail', async () => {
    // A 320px thumbnail in the full-bleed gallery would look soft on any
    // modern screen.
    renderHook(() => useRecipePhotoUrls('b1', 'r1', ['a']));
    await waitFor(() => expect(h.imageObjectUrl).toHaveBeenCalled());
    expect(h.imageObjectUrl).toHaveBeenCalledWith('b1', 'r1', 'a', 'image');
  });

  it('is NOT ready while one photo is still missing', async () => {
    // Partial readiness would let the gallery paint, then grow, and the
    // "N / total" counter would climb while the user watched.
    h.imageObjectUrl.mockImplementation(async (_b, _r, id) =>
      id === 'a' ? 'blob:a' : null,
    );
    const { result } = renderHook(() =>
      useRecipePhotoUrls('b1', 'r1', ['a', 'b']),
    );
    await waitFor(() => expect(result.current.urls).toEqual({ a: 'blob:a' }));
    expect(result.current.ready).toBe(false);
  });

  it('is not ready for a recipe with no photos', async () => {
    const { result } = renderHook(() => useRecipePhotoUrls('b1', 'r1', []));
    await waitFor(() => expect(result.current.urls).toEqual({}));
    expect(result.current.ready).toBe(false);
    expect(h.imageObjectUrl).not.toHaveBeenCalled();
  });

  it('does not refetch when the same ids re-render', async () => {
    const { result, rerender } = renderHook(
      ({ ids }) => useRecipePhotoUrls('b1', 'r1', ids),
      { initialProps: { ids: ['a'] } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    rerender({ ids: ['a'] }); // a new array with the same contents
    expect(h.imageObjectUrl).toHaveBeenCalledTimes(1);
  });

  it('refetches when the recipe changes', async () => {
    const { result, rerender } = renderHook(
      ({ recipeId }) => useRecipePhotoUrls('b1', recipeId, ['a']),
      { initialProps: { recipeId: 'r1' } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    rerender({ recipeId: 'r2' });
    await waitFor(() => expect(h.imageObjectUrl).toHaveBeenCalledTimes(2));
    expect(h.imageObjectUrl).toHaveBeenLastCalledWith('b1', 'r2', 'a', 'image');
  });
});
