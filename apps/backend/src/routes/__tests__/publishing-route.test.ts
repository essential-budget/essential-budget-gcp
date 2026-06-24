/**
 * In-process HTTP tests for the publishing routes (no running server, no DB):
 * the Hono handlers run with auth/access-control + repository stubbed via
 * bun:test mock.module. Covers the wiring the DB-direct integration tests do not:
 * success shapes (201), the 404 shapes, the Zod 400, idempotent unpublish, the
 * "my published content" listing, the UNAUTHENTICATED public read (200/404), and
 * every error->500 path.
 *
 * The two route apps share a repository mock; the public read app is
 * deliberately exercised WITHOUT the auth middleware in scope, proving it needs
 * no token (it is mounted before auth in index.ts).
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3461';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

const repo = {
  publishList: mock(async () => null as unknown),
  publishRecipe: mock(async () => null as unknown),
  unpublish: mock(async () => true),
  listOwn: mock(async () => [] as unknown[]),
  getPublicBySlug: mock(async () => null as unknown),
  getForImportBySlug: mock(async () => null as unknown),
};

// The import route dispatches into the list / recipe repositories to clone or
// import the snapshot; stub both so the route wiring is tested without a DB.
const listRepo = {
  createList: mock(async () => ({ id: 'new-list' }) as unknown),
  materializeEntries: mock(async () => [] as unknown[]),
};
const recipeRepo = {
  createRecipe: mock(async () => ({ id: 'new-recipe' }) as unknown),
  replaceIngredients: mock(async () => [] as unknown[]),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('pgUserId', PG_USER_ID);
    c.set('budgetId', c.req.param('budgetId'));
    await next();
  },
}));
mock.module('../../utils/user-helpers', () => ({
  getAuthenticatedPgUser: async () => ({ id: PG_USER_ID }),
}));
mock.module('../../repositories', () => ({
  createPublishedItemSetRepository: () => repo,
  createShoppingListRepository: () => listRepo,
  createRecipeRepository: () => recipeRepo,
}));

const { default: publishingApp } = await import('../publishing');
const { default: publishedApp } = await import('../published');

const app = new Hono();
app.route('/api', publishingApp);
// The public read is mounted at its own prefix WITHOUT the auth app, mirroring
// index.ts (it is unauthenticated). No auth middleware is in this app at all.
app.route('/api/published', publishedApp);

const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  Object.values(repo).forEach((m) => m.mockClear());
  Object.values(listRepo).forEach((m) => m.mockClear());
  Object.values(recipeRepo).forEach((m) => m.mockClear());
  repo.publishList.mockResolvedValue(null);
  repo.publishRecipe.mockResolvedValue(null);
  repo.unpublish.mockResolvedValue(true);
  repo.listOwn.mockResolvedValue([]);
  repo.getPublicBySlug.mockResolvedValue(null);
  repo.getForImportBySlug.mockResolvedValue(null);
  listRepo.createList.mockResolvedValue({ id: 'new-list' });
  listRepo.materializeEntries.mockResolvedValue([]);
  recipeRepo.createRecipe.mockResolvedValue({ id: 'new-recipe' });
  recipeRepo.replaceIngredients.mockResolvedValue([]);
});

describe('publish a list', () => {
  const URL = '/api/budgets/b1/shopping-lists/l1/publish';

  it('returns 201 with the published artifact on success', async () => {
    repo.publishList.mockResolvedValueOnce({
      id: 'p1',
      slug: 'groceries-abc123',
    });
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'p1', slug: 'groceries-abc123' });
    // budgetId + listId flow through from the path.
    const call = repo.publishList.mock.calls[0] as unknown[];
    expect(call[1]).toBe('b1');
    expect(call[2]).toBe('l1');
  });

  it('passes an opt-in headlineTotal through to the repo', async () => {
    repo.publishList.mockResolvedValueOnce({ id: 'p1' });
    await app.request(URL, json({ headlineTotal: 4200 }));
    const call = repo.publishList.mock.calls[0] as unknown[];
    expect(call[3]).toEqual({ headlineTotal: 4200 });
  });

  it('returns 404 when the list is missing or not edit-accessible', async () => {
    repo.publishList.mockResolvedValueOnce(null);
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(404);
  });

  it('rejects a negative headlineTotal with 400 (Zod)', async () => {
    const res = await app.request(URL, json({ headlineTotal: -1 }));
    expect(res.status).toBe(400);
    expect(repo.publishList).not.toHaveBeenCalled();
  });

  it('maps a repo error to 500', async () => {
    repo.publishList.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(500);
  });
});

describe('publish a recipe', () => {
  const URL = '/api/budgets/b1/recipes/r1/publish';

  it('returns 201 on success and 404 when the recipe is missing', async () => {
    repo.publishRecipe.mockResolvedValueOnce({
      id: 'p2',
      slug: 'pancakes-xyz789',
    });
    const ok = await app.request(URL, json({}));
    expect(ok.status).toBe(201);
    expect((repo.publishRecipe.mock.calls[0] as unknown[])[2]).toBe('r1');

    repo.publishRecipe.mockResolvedValueOnce(null);
    const missing = await app.request(URL, json({}));
    expect(missing.status).toBe(404);
  });

  it('maps a repo error to 500', async () => {
    repo.publishRecipe.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(500);
  });
});

describe('unpublish', () => {
  const URL = '/api/budgets/b1/publish/p1';

  it('returns success (idempotent: the repo no-ops an unknown id)', async () => {
    repo.unpublish.mockResolvedValueOnce(false);
    const res = await app.request(URL, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const call = repo.unpublish.mock.calls[0] as unknown[];
    expect(call[0]).toBe(PG_USER_ID); // owner-scoped delete
    expect(call[1]).toBe('p1');
  });

  it('maps a repo error to 500', async () => {
    repo.unpublish.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(URL, { method: 'DELETE' });
    expect(res.status).toBe(500);
  });
});

describe('my published content', () => {
  it('returns { published } for the caller', async () => {
    repo.listOwn.mockResolvedValueOnce([{ id: 'p1', kind: 'list' }]);
    const res = await app.request('/api/published-by-me');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      published: [{ id: 'p1', kind: 'list' }],
    });
    expect((repo.listOwn.mock.calls[0] as unknown[])[0]).toBe(PG_USER_ID);
  });

  it('maps a repo error to 500', async () => {
    repo.listOwn.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request('/api/published-by-me');
    expect(res.status).toBe(500);
  });

  it('owner-unpublishes by id with no budget context', async () => {
    repo.unpublish.mockResolvedValueOnce(true);
    const res = await app.request('/api/published-by-me/p1', {
      method: 'DELETE',
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const call = repo.unpublish.mock.calls[0] as unknown[];
    expect(call[0]).toBe(PG_USER_ID);
    expect(call[1]).toBe('p1');
  });

  it('maps an owner-unpublish repo error to 500', async () => {
    repo.unpublish.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request('/api/published-by-me/p1', {
      method: 'DELETE',
    });
    expect(res.status).toBe(500);
  });
});

describe('public read (no auth)', () => {
  it('returns the snapshot view for a known slug', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce({
      slug: 'pancakes-xyz789',
      kind: 'recipe',
      title: 'Pancakes',
      snapshot: { kind: 'recipe', title: 'Pancakes', items: [] },
    });
    const res = await app.request('/api/published/pancakes-xyz789');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { title: string };
    expect(body.title).toBe('Pancakes');
    expect((repo.getPublicBySlug.mock.calls[0] as unknown[])[0]).toBe(
      'pancakes-xyz789',
    );
  });

  it('returns 404 for an unknown slug', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce(null);
    const res = await app.request('/api/published/nope');
    expect(res.status).toBe(404);
  });

  it('maps a repo error to 500', async () => {
    repo.getPublicBySlug.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request('/api/published/x');
    expect(res.status).toBe(500);
  });
});

describe('public JSON-LD read (no auth)', () => {
  it('emits schema.org Recipe JSON-LD for a recipe slug', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce({
      slug: 'pancakes-xyz789',
      kind: 'recipe',
      title: 'Pancakes',
      snapshot: {
        kind: 'recipe',
        title: 'Pancakes',
        items: [{ nm: 'flour', qty: 2, unit: 'cup' }],
        instructions: 'Mix.',
        servings: 4,
      },
    });
    const res = await app.request('/api/published/pancakes-xyz789/jsonld');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/ld+json');
    const doc = (await res.json()) as Record<string, unknown>;
    expect(doc['@type']).toBe('Recipe');
    expect(doc.recipeIngredient).toEqual(['2 cup flour']);
  });

  it('returns 404 for an unknown slug', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce(null);
    const res = await app.request('/api/published/nope/jsonld');
    expect(res.status).toBe(404);
  });

  it('maps a repo error to 500', async () => {
    repo.getPublicBySlug.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request('/api/published/x/jsonld');
    expect(res.status).toBe(500);
  });
});

describe('import / clone a published snapshot', () => {
  const URL = '/api/budgets/b1/import';

  it('clones a published LIST into a new list and returns {kind,id}', async () => {
    repo.getForImportBySlug.mockResolvedValueOnce({
      id: 'pub1',
      snapshot: {
        kind: 'list',
        title: 'Weekly groceries',
        items: [{ nm: 'Milk', qty: 2, unit: 'gal' }],
      },
    });
    listRepo.createList.mockResolvedValueOnce({ id: 'list-9' });
    const res = await app.request(URL, json({ slug: 'weekly-abc123' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ kind: 'list', id: 'list-9' });
    // The new list is created in the target budget, then the entries materialized.
    expect((listRepo.createList.mock.calls[0] as unknown[])[1]).toBe('b1');
    expect(listRepo.materializeEntries).toHaveBeenCalledTimes(1);
    const matCall = listRepo.materializeEntries.mock.calls[0] as unknown[];
    expect(matCall[2]).toBe('list-9'); // into the freshly created list
    expect(recipeRepo.createRecipe).not.toHaveBeenCalled();
  });

  it('imports a published RECIPE with provenance + ingredients', async () => {
    repo.getForImportBySlug.mockResolvedValueOnce({
      id: 'pub2',
      snapshot: {
        kind: 'recipe',
        title: 'Pancakes',
        items: [{ nm: 'flour', qty: 2, unit: 'cup' }],
        instructions: 'Mix and cook.',
        servings: 4,
      },
    });
    recipeRepo.createRecipe.mockResolvedValueOnce({ id: 'recipe-7' });
    const res = await app.request(URL, json({ slug: 'pancakes-xyz789' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ kind: 'recipe', id: 'recipe-7' });
    const createCall = recipeRepo.createRecipe.mock.calls[0] as unknown[];
    expect(createCall[1]).toBe('b1'); // target budget
    expect(createCall[2]).toMatchObject({ title: 'Pancakes', serv: 4 });
    expect(createCall[3]).toEqual({ srcPub: 'pub2' }); // source_published_id provenance
    expect(recipeRepo.replaceIngredients).toHaveBeenCalledTimes(1);
    expect(listRepo.createList).not.toHaveBeenCalled();
  });

  it('does not materialize when a cloned list snapshot has no items', async () => {
    repo.getForImportBySlug.mockResolvedValueOnce({
      id: 'pub3',
      snapshot: { kind: 'list', title: 'Empty', items: [] },
    });
    const res = await app.request(URL, json({ slug: 'empty-000000' }));
    expect(res.status).toBe(201);
    expect(listRepo.createList).toHaveBeenCalledTimes(1);
    expect(listRepo.materializeEntries).not.toHaveBeenCalled();
  });

  it('returns 404 when the slug is not a published snapshot', async () => {
    repo.getForImportBySlug.mockResolvedValueOnce(null);
    const res = await app.request(URL, json({ slug: 'missing' }));
    expect(res.status).toBe(404);
    expect(listRepo.createList).not.toHaveBeenCalled();
    expect(recipeRepo.createRecipe).not.toHaveBeenCalled();
  });

  it('returns 404 when the target budget is not edit-accessible (create -> null)', async () => {
    repo.getForImportBySlug.mockResolvedValueOnce({
      id: 'pub4',
      snapshot: { kind: 'list', title: 'X', items: [{ nm: 'a', qty: 1 }] },
    });
    listRepo.createList.mockResolvedValueOnce(null);
    const res = await app.request(URL, json({ slug: 'x-111111' }));
    expect(res.status).toBe(404);
    expect(listRepo.materializeEntries).not.toHaveBeenCalled();
  });

  it('rejects a blank slug with 400 (Zod)', async () => {
    const res = await app.request(URL, json({ slug: '' }));
    expect(res.status).toBe(400);
    expect(repo.getForImportBySlug).not.toHaveBeenCalled();
  });

  it('maps a repo error to 500', async () => {
    repo.getForImportBySlug.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(URL, json({ slug: 'x-222222' }));
    expect(res.status).toBe(500);
  });
});
