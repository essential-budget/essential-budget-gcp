/**
 * PublishingApiService (plan sections 8, 10). Verifies each call hits the right
 * endpoint with the right method + body, returns the server payload, propagates
 * (does NOT swallow) an HTTP error, and that publish with no opts sends an empty
 * body (discloses nothing, D8). Only ApiClient is mocked, so the URL/body
 * construction is the behavior under test.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ mockRequest: vi.fn(), mockFetch: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: h.mockRequest }) },
}));
vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: h.mockFetch,
}));
vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => `https://api.test${path}`,
}));

import { PublishingApiService } from './PublishingApiService';
import type {
  ImportResult,
  PublicSnapshotView,
  PublishedItemSet,
} from '@my-eb-app/shared/schemas/budget-tracker';

const svc = PublishingApiService.getInstance();

const PUBLISHED: PublishedItemSet = {
  id: 'pub-1',
  slug: 'my-list-abc',
  kind: 'list',
  title: 'Weekly groceries',
  srcListId: 'list-1',
  srcRecipeId: null,
  snapshot: { kind: 'list', title: 'Weekly groceries', items: [] },
  cre: new Date(),
  upd: new Date(),
};

describe('PublishingApiService', () => {
  beforeEach(() => vi.clearAllMocks());

  it('publishes a list to the entity-scoped route and returns the artifact', async () => {
    h.mockRequest.mockResolvedValueOnce(PUBLISHED);
    const out = await svc.publishList('b1', 'list-1', { headlineTotal: 1299 });
    expect(out).toBe(PUBLISHED);
    expect(h.mockRequest).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b1/shopping-lists/list-1/publish',
      { headlineTotal: 1299 },
      { correlationId: undefined },
    );
  });

  it('publishes a recipe to the recipe publish route', async () => {
    h.mockRequest.mockResolvedValueOnce({ ...PUBLISHED, kind: 'recipe' });
    await svc.publishRecipe('b1', 'r-1');
    expect(h.mockRequest).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b1/recipes/r-1/publish',
      {}, // no opts -> empty body, discloses nothing (D8)
      { correlationId: undefined },
    );
  });

  it('unpublishes by id via DELETE on the budget publish route', async () => {
    h.mockRequest.mockResolvedValueOnce({ success: true });
    await svc.unpublish('b1', 'pub-1');
    expect(h.mockRequest).toHaveBeenCalledWith(
      'DELETE',
      '/api/budgets/b1/publish/pub-1',
      undefined,
      { correlationId: undefined },
    );
  });

  it('lists the caller own published content and unwraps the envelope', async () => {
    h.mockRequest.mockResolvedValueOnce({ published: [PUBLISHED] });
    const out = await svc.listOwnPublished();
    expect(out).toEqual([PUBLISHED]);
    expect(h.mockRequest).toHaveBeenCalledWith('GET', '/api/published-by-me');
  });

  it('propagates an HTTP error (no swallowing) so the caller can surface it', async () => {
    h.mockRequest.mockRejectedValueOnce(new Error('Failed to publish list'));
    await expect(svc.publishList('b1', 'list-1')).rejects.toThrow(
      'Failed to publish list',
    );
  });

  it('forwards a correlation id through to the request options', async () => {
    h.mockRequest.mockResolvedValueOnce(PUBLISHED);
    await svc.publishList('b1', 'list-1', {}, { correlationId: 'corr-9' });
    expect(h.mockRequest).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b1/shopping-lists/list-1/publish',
      {},
      { correlationId: 'corr-9' },
    );
  });

  // --- consumer side (6.1c.2) ---

  const PUBLIC_VIEW: PublicSnapshotView = {
    slug: 'my-list-abc',
    kind: 'list',
    title: 'Weekly groceries',
    snapshot: {
      kind: 'list',
      title: 'Weekly groceries',
      items: [{ nm: 'Milk', qty: 1 }],
    },
  };

  it('reads a public snapshot by slug WITHOUT auth (skipAuth) and validates it', async () => {
    h.mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => PUBLIC_VIEW,
    });
    const out = await svc.getPublicSnapshot('my-list-abc');
    expect(out).toEqual(PUBLIC_VIEW);
    // Public read must not use the authenticated ApiClient.
    expect(h.mockRequest).not.toHaveBeenCalled();
    expect(h.mockFetch).toHaveBeenCalledWith(
      'https://api.test/api/published/my-list-abc',
      { skipAuth: true, method: 'GET' },
    );
  });

  it('url-encodes the slug in the public read path', async () => {
    h.mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => PUBLIC_VIEW,
    });
    await svc.getPublicSnapshot('a b/c');
    expect(h.mockFetch).toHaveBeenCalledWith(
      'https://api.test/api/published/a%20b%2Fc',
      { skipAuth: true, method: 'GET' },
    );
  });

  it('returns null for a 404 (unknown / unpublished slug)', async () => {
    h.mockFetch.mockResolvedValueOnce({ ok: false, status: 404 });
    expect(await svc.getPublicSnapshot('gone')).toBeNull();
  });

  it('throws on a non-404 public-read failure', async () => {
    h.mockFetch.mockResolvedValueOnce({ ok: false, status: 500 });
    await expect(svc.getPublicSnapshot('boom')).rejects.toThrow(
      'Failed to load published content',
    );
  });

  it('imports a snapshot by slug into a chosen budget and returns kind + id', async () => {
    const result: ImportResult = { kind: 'recipe', id: 'r-9' };
    h.mockRequest.mockResolvedValueOnce(result);
    const out = await svc.importSnapshot('b2', 'my-list-abc', {
      correlationId: 'corr-1',
    });
    expect(out).toEqual(result);
    expect(h.mockRequest).toHaveBeenCalledWith(
      'POST',
      '/api/budgets/b2/import',
      { slug: 'my-list-abc' },
      { correlationId: 'corr-1' },
    );
  });

  it('propagates an import HTTP error (no swallowing)', async () => {
    h.mockRequest.mockRejectedValueOnce(new Error('Failed to import'));
    await expect(svc.importSnapshot('b2', 'slug')).rejects.toThrow(
      'Failed to import',
    );
  });
});

describe('publicImageUrl (P.9c)', () => {
  it('addresses a published photo through the public slug route', () => {
    expect(svc.publicImageUrl('soup-xyz', 'img-1', 'image')).toBe(
      '/api/published/soup-xyz/images/img-1/image',
    );
    expect(svc.publicImageUrl('soup-xyz', 'img-1', 'thumb')).toBe(
      '/api/published/soup-xyz/images/img-1/thumb',
    );
  });

  it('never builds a budget-scoped URL', () => {
    // A budget-scoped path would need a token a signed-out reader does not have,
    // and would put a live budget id on a public page (D8).
    expect(svc.publicImageUrl('soup-xyz', 'img-1', 'image')).not.toContain(
      '/budgets/',
    );
  });

  it('escapes a slug so it cannot break out of the path', () => {
    expect(svc.publicImageUrl('a/b?c', 'img-1', 'image')).toBe(
      '/api/published/a%2Fb%3Fc/images/img-1/image',
    );
  });
});
