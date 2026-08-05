/**
 * RecipeApiService.imageObjectUrl (recipe photos plan, P.10).
 *
 * The photo serve route is authenticated. Using its path as an `<img src>`
 * sends no bearer token, so it 401s and the gallery renders broken images; the
 * bytes have to be fetched with the token and handed over as an object URL.
 * That was a shipped bug, invisible to every gallery test because they all stub
 * the URL builder.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: h.fetchWithAuth,
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(() => () => {}) },
}));

import { recipeApiService } from './RecipeApiService';

const ok = () => ({ ok: true, blob: async () => new Blob(['jpeg']) });

beforeEach(() => {
  vi.clearAllMocks();
  h.fetchWithAuth.mockResolvedValue(ok());
  let n = 0;
  globalThis.URL.createObjectURL = vi.fn(() => `blob:generated-${++n}`);
});

describe('imageObjectUrl', () => {
  it('fetches WITH auth and returns an object URL, never the raw path', async () => {
    const url = await recipeApiService.imageObjectUrl(
      'b1',
      'r1',
      'i1',
      'image',
    );
    expect(h.fetchWithAuth).toHaveBeenCalledWith(
      '/api/budgets/b1/recipes/r1/images/i1/image',
      { method: 'GET' },
    );
    expect(url).toMatch(/^blob:/);
    expect(url).not.toContain('/api/');
  });

  it('asks for the thumbnail variant when told to', async () => {
    await recipeApiService.imageObjectUrl('b1', 'r1', 'i2', 'thumb');
    expect(h.fetchWithAuth).toHaveBeenCalledWith(
      '/api/budgets/b1/recipes/r1/images/i2/thumb',
      { method: 'GET' },
    );
  });

  it('caches per photo, so re-opening a gallery refetches nothing', async () => {
    // An image object is immutable at its id: a replacement is a new id.
    const first = await recipeApiService.imageObjectUrl(
      'b1',
      'r1',
      'i3',
      'image',
    );
    const second = await recipeApiService.imageObjectUrl(
      'b1',
      'r1',
      'i3',
      'image',
    );
    expect(second).toBe(first);
    expect(h.fetchWithAuth).toHaveBeenCalledTimes(1);
  });

  it('does not confuse the two variants of one photo', async () => {
    const full = await recipeApiService.imageObjectUrl(
      'b1',
      'r1',
      'i4',
      'image',
    );
    const thumb = await recipeApiService.imageObjectUrl(
      'b1',
      'r1',
      'i4',
      'thumb',
    );
    expect(thumb).not.toBe(full);
    expect(h.fetchWithAuth).toHaveBeenCalledTimes(2);
  });

  it('returns null on a non-ok response rather than a broken URL', async () => {
    h.fetchWithAuth.mockResolvedValueOnce({ ok: false, status: 404 });
    expect(
      await recipeApiService.imageObjectUrl('b1', 'r1', 'missing', 'image'),
    ).toBeNull();
  });

  it('returns null when the request throws, and caches nothing', async () => {
    h.fetchWithAuth.mockRejectedValueOnce(new Error('offline'));
    expect(
      await recipeApiService.imageObjectUrl('b1', 'r1', 'i5', 'image'),
    ).toBeNull();
    h.fetchWithAuth.mockResolvedValueOnce(ok());
    expect(
      await recipeApiService.imageObjectUrl('b1', 'r1', 'i5', 'image'),
    ).toMatch(/^blob:/);
  });
});
