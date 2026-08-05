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

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import { readFile } from 'fs/promises';
import { join } from 'path';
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
  getBySlugWithId: mock(async () => null as unknown),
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
// The import path inserts the importer's OWN photo rows (P.9b).
const imageRepo = {
  insert: mock(async () => ({ id: 'img' }) as unknown),
};

// Every override below spreads the real module and gates on routeMockActive,
// delegating back to the real binding after this file's afterAll: bun's
// mock.module is process-global with no unmock, and this file's old naked
// barrel replacement (three factories, nothing else) erased every other
// repository factory from the namespace later files capture (D-035).
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

const realAuth = { ...(await import('../../middleware/auth')) };
const realAccessControl = { ...(await import('../../utils/access-control')) };
const realUserHelpers = { ...(await import('../../utils/user-helpers')) };
const realBarrel = { ...(await import('../../repositories')) };
const realRecipeImageModule = {
  ...(await import('../../repositories/recipe-image.repository')),
};

mock.module('../../middleware/auth', () => ({
  ...realAuth,
  authMiddleware: async (c: Context, next: Next) => {
    if (!routeMockActive) return realAuth.authMiddleware(c, next);
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/access-control', () => ({
  ...realAccessControl,
  requireBudgetAccess: (
    ...gateArgs: Parameters<typeof realAccessControl.requireBudgetAccess>
  ) => {
    const realGate = realAccessControl.requireBudgetAccess(...gateArgs);
    return async (c: Context, next: Next) => {
      if (!routeMockActive) return realGate(c, next);
      c.set('pgUserId', PG_USER_ID);
      c.set('budgetId', c.req.param('budgetId'));
      await next();
    };
  },
}));
mock.module('../../utils/user-helpers', () => ({
  ...realUserHelpers,
  getAuthenticatedPgUser: (async (
    ...args: Parameters<typeof realUserHelpers.getAuthenticatedPgUser>
  ) =>
    routeMockActive
      ? ({ id: PG_USER_ID } as never)
      : realUserHelpers.getAuthenticatedPgUser(
          ...args,
        )) as typeof realUserHelpers.getAuthenticatedPgUser,
}));
mock.module('../../repositories', () => ({
  ...realBarrel,
  createPublishedItemSetRepository: (
    ...args: Parameters<typeof realBarrel.createPublishedItemSetRepository>
  ) =>
    routeMockActive
      ? (repo as unknown as ReturnType<
          typeof realBarrel.createPublishedItemSetRepository
        >)
      : realBarrel.createPublishedItemSetRepository(...args),
  createShoppingListRepository: (
    ...args: Parameters<typeof realBarrel.createShoppingListRepository>
  ) =>
    routeMockActive
      ? (listRepo as unknown as ReturnType<
          typeof realBarrel.createShoppingListRepository
        >)
      : realBarrel.createShoppingListRepository(...args),
  createRecipeRepository: (
    ...args: Parameters<typeof realBarrel.createRecipeRepository>
  ) =>
    routeMockActive
      ? (recipeRepo as unknown as ReturnType<
          typeof realBarrel.createRecipeRepository
        >)
      : realBarrel.createRecipeRepository(...args),
}));
// The import route reaches the image repository by direct module path, not
// through the ../../repositories barrel, so it needs its own stub.
mock.module('../../repositories/recipe-image.repository', () => ({
  ...realRecipeImageModule,
  createRecipeImageRepository: (
    ...args: Parameters<
      typeof realRecipeImageModule.createRecipeImageRepository
    >
  ) =>
    routeMockActive
      ? (imageRepo as unknown as ReturnType<
          typeof realRecipeImageModule.createRecipeImageRepository
        >)
      : realRecipeImageModule.createRecipeImageRepository(...args),
}));

const { default: publishingApp, publishingPhotoDeps } = await import(
  '../publishing'
);
const { default: publishedApp, publishedPhotoDeps } = await import(
  '../published'
);

// Storage is injected through the routes' own deps holders rather than
// mock.module'd: mocking object-storage.service process-wide would strip the
// real module for its own unit test in the same run (the hazard P.3a hit).
let copied: Array<[string, string]> = [];
let downloaded: string[] = [];
let uploaded: Array<{ imagePath: string; thumbnailPath: string }> = [];
let deletedObjects: string[][] = [];
let copyFails = false;
let downloadFails = false;
publishingPhotoDeps.copyObject = async (from: string, to: string) => {
  if (copyFails) throw new Error('storage unavailable');
  copied.push([from, to]);
};
publishedPhotoDeps.downloadObject = async (path: string) => {
  if (downloadFails) throw new Error('no such object');
  downloaded.push(path);
  return Buffer.from('jpeg-bytes');
};
publishingPhotoDeps.downloadObject = async (path: string) => {
  if (downloadFails) throw new Error('no such object');
  downloaded.push(path);
  return Buffer.from(`jpeg-bytes-${path}`);
};
publishingPhotoDeps.uploadObjectPair = async (paths) => {
  uploaded.push(paths);
};
publishingPhotoDeps.deleteObjects = async (paths: string[]) => {
  deletedObjects.push(paths);
};

const app = new Hono();
app.route('/api', publishingApp);
// The public read is mounted at its own prefix WITHOUT the auth app, mirroring
// index.ts (it is unauthenticated). No auth middleware is in this app at all.
app.route('/api/published', publishedApp);

/**
 * Wrap a published row in the `PublishOutcome` the repository now returns. The
 * copy list is what the route uses to duplicate photos into the published
 * prefix; a list, and a recipe with no photos, both carry an empty one.
 */
const outcome = (
  published: unknown,
  imagesToCopy: unknown[] = [],
  sourceRecipeId: string | null = null,
) => ({ published, imagesToCopy, sourceRecipeId, sourceBudgetId: 'b1' });

const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  copied = [];
  downloaded = [];
  uploaded = [];
  deletedObjects = [];
  copyFails = false;
  downloadFails = false;
  imageRepo.insert.mockClear();
  imageRepo.insert.mockResolvedValue({ id: 'img' });
  Object.values(repo).forEach((m) => m.mockClear());
  Object.values(listRepo).forEach((m) => m.mockClear());
  Object.values(recipeRepo).forEach((m) => m.mockClear());
  repo.publishList.mockResolvedValue(null);
  repo.publishRecipe.mockResolvedValue(null);
  repo.unpublish.mockResolvedValue(true);
  repo.listOwn.mockResolvedValue([]);
  repo.getPublicBySlug.mockResolvedValue(null);
  repo.getBySlugWithId.mockResolvedValue(null);
  listRepo.createList.mockResolvedValue({ id: 'new-list' });
  listRepo.materializeEntries.mockResolvedValue([]);
  recipeRepo.createRecipe.mockResolvedValue({ id: 'new-recipe' });
  recipeRepo.replaceIngredients.mockResolvedValue([]);
});

describe('publish a list', () => {
  const URL = '/api/budgets/b1/shopping-lists/l1/publish';

  it('returns 201 with the published artifact on success', async () => {
    repo.publishList.mockResolvedValueOnce(
      outcome({ id: 'p1', slug: 'groceries-abc123' }),
    );
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'p1', slug: 'groceries-abc123' });
    // budgetId + listId flow through from the path.
    const call = repo.publishList.mock.calls[0] as unknown[];
    expect(call[1]).toBe('b1');
    expect(call[2]).toBe('l1');
  });

  it('passes an opt-in headlineTotal through to the repo', async () => {
    repo.publishList.mockResolvedValueOnce(outcome({ id: 'p1' }));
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
    repo.publishRecipe.mockResolvedValueOnce(
      outcome({ id: 'p2', slug: 'pancakes-xyz789' }),
    );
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
    repo.getBySlugWithId.mockResolvedValueOnce({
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
    repo.getBySlugWithId.mockResolvedValueOnce({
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
    repo.getBySlugWithId.mockResolvedValueOnce({
      id: 'pub3',
      snapshot: { kind: 'list', title: 'Empty', items: [] },
    });
    const res = await app.request(URL, json({ slug: 'empty-000000' }));
    expect(res.status).toBe(201);
    expect(listRepo.createList).toHaveBeenCalledTimes(1);
    expect(listRepo.materializeEntries).not.toHaveBeenCalled();
  });

  it('returns 404 when the slug is not a published snapshot', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(null);
    const res = await app.request(URL, json({ slug: 'missing' }));
    expect(res.status).toBe(404);
    expect(listRepo.createList).not.toHaveBeenCalled();
    expect(recipeRepo.createRecipe).not.toHaveBeenCalled();
  });

  it('returns 404 when the target budget is not edit-accessible (create -> null)', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce({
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
    expect(repo.getBySlugWithId).not.toHaveBeenCalled();
  });

  it('maps a repo error to 500', async () => {
    repo.getBySlugWithId.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(URL, json({ slug: 'x-222222' }));
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Recipe photos travel with a publish (recipe photos plan, P.9a; decisions 4, 8)
// ---------------------------------------------------------------------------

const IMG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const IMG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const photo = (id: string, sort: number, prim = false) => ({
  id,
  sort,
  prim,
  w: 1200,
  h: 900,
});

describe('publishing copies a recipe photo into the published prefix', () => {
  const URL = '/api/budgets/b1/recipes/r1/publish';

  it('copies each photo COPY, from the budget prefix to the published one', async () => {
    // Decision 8: copies, never references. The destination is keyed by the
    // PUBLISHED id, so the public page never exposes a budget id, and the
    // publisher deleting the original afterwards cannot change what a reader
    // sees.
    repo.publishRecipe.mockResolvedValueOnce(
      outcome(
        { id: 'pub9', slug: 'stew-abc123' },
        [photo(IMG_A, 0, true)],
        'r1',
      ),
    );
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(201);

    expect(copied).toEqual([
      [`recipes/b1/r1/${IMG_A}.jpg`, `published/pub9/${IMG_A}.jpg`],
      [`recipes/b1/r1/${IMG_A}_thumb.jpg`, `published/pub9/${IMG_A}_thumb.jpg`],
    ]);
  });

  it('copies every photo, full size and thumbnail', async () => {
    repo.publishRecipe.mockResolvedValueOnce(
      outcome(
        { id: 'pub9', slug: 's' },
        [photo(IMG_A, 0, true), photo(IMG_B, 1)],
        'r1',
      ),
    );
    await app.request(URL, json({}));
    expect(copied).toHaveLength(4);
  });

  it('copies nothing when a LIST is published', async () => {
    // A list has no photos; the copy step must not run at all for it.
    repo.publishList.mockResolvedValueOnce(outcome({ id: 'pubL', slug: 'l' }));
    const res = await app.request(
      '/api/budgets/b1/shopping-lists/l1/publish',
      json({}),
    );
    expect(res.status).toBe(201);
    expect(copied).toEqual([]);
  });

  it('never leaks the copy plan into the public publish response', async () => {
    // The outcome carries sourceBudgetId so the route can derive a path. That
    // is internal: D8 keeps budget ids out of anything published.
    repo.publishRecipe.mockResolvedValueOnce(
      outcome(
        { id: 'pub9', slug: 'stew-abc123' },
        [photo(IMG_A, 0, true)],
        'r1',
      ),
    );
    const body = await (await app.request(URL, json({}))).json();
    expect(body).toEqual({ id: 'pub9', slug: 'stew-abc123' });
  });

  it('surfaces a failed copy as a 500 rather than reporting success', async () => {
    // The snapshot is already committed, so the publish is not undone; the
    // caller has to learn the gallery did not arrive, and re-publishing is the
    // idempotent repair.
    copyFails = true;
    repo.publishRecipe.mockResolvedValueOnce(
      outcome({ id: 'pub9', slug: 's' }, [photo(IMG_A, 0, true)], 'r1'),
    );
    const res = await app.request(URL, json({}));
    expect(res.status).toBe(500);
  });
});

describe('public photo read (no auth)', () => {
  const url = (slug: string, imageId: string, variant = 'image') =>
    `/api/published/${slug}/images/${imageId}/${variant}`;

  const withPhotos = {
    id: 'pub9',
    snapshot: {
      kind: 'recipe',
      title: 'Stew',
      items: [],
      images: [photo(IMG_A, 0, true)],
    },
  };

  it('serves the bytes with PUBLIC cache headers and no token', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    const res = await app.request(url('stew-abc123', IMG_A));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
    // `public`, unlike the budget-scoped route's `private`: these bytes are
    // world-readable by design, so a shared cache holding them is correct.
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=86400, immutable',
    );
  });

  it('derives the object path from the PUBLISHED id, never a stored string', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    await app.request(url('stew-abc123', IMG_A));
    expect(downloaded).toEqual([`published/pub9/${IMG_A}.jpg`]);
  });

  it('serves the thumbnail variant from the _thumb object', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    await app.request(url('stew-abc123', IMG_A, 'thumb'));
    expect(downloaded).toEqual([`published/pub9/${IMG_A}_thumb.jpg`]);
  });

  it('404s an image id that is not in THIS snapshot, without touching storage', async () => {
    // The security property: membership of the snapshot's own image list is
    // what authorizes the read, so a crafted id cannot address another
    // publish's object and no path is ever built for it.
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    const res = await app.request(url('stew-abc123', IMG_B));
    expect(res.status).toBe(404);
    expect(downloaded).toEqual([]);
  });

  it('404s a snapshot that carries no images at all (a published list)', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce({
      id: 'pubL',
      snapshot: { kind: 'list', title: 'L', items: [] },
    });
    const res = await app.request(url('l-abc123', IMG_A));
    expect(res.status).toBe(404);
    expect(downloaded).toEqual([]);
  });

  it('404s an unknown slug', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(null);
    expect((await app.request(url('nope', IMG_A))).status).toBe(404);
    expect(downloaded).toEqual([]);
  });

  it('rejects an unknown variant with 400 before reading anything', async () => {
    const res = await app.request(url('stew-abc123', IMG_A, 'original'));
    expect(res.status).toBe(400);
    expect(repo.getBySlugWithId).not.toHaveBeenCalled();
  });

  it('404s when the object is missing, rather than 500', async () => {
    // The copy may not have landed. The reader's next move is the same either
    // way, and a 500 would page someone for a missing picture.
    downloadFails = true;
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    const res = await app.request(url('stew-abc123', IMG_A));
    expect(res.status).toBe(404);
  });
});

describe('published JSON-LD carries the photos (A3)', () => {
  it('emits absolute image URLs, primary first', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce({
      slug: 'stew-abc123',
      kind: 'recipe',
      title: 'Stew',
      snapshot: {
        kind: 'recipe',
        title: 'Stew',
        items: [{ nm: 'beef', qty: 1 }],
        // Deliberately out of order: the primary is second by sort.
        images: [photo(IMG_A, 0), photo(IMG_B, 1, true)],
      },
    });
    const res = await app.request('/api/published/stew-abc123/jsonld');
    const doc = (await res.json()) as { image: string[] };
    expect(doc.image).toEqual([
      `http://localhost/api/published/stew-abc123/images/${IMG_B}/image`,
      `http://localhost/api/published/stew-abc123/images/${IMG_A}/image`,
    ]);
  });

  it('omits image entirely for a recipe with no photos', async () => {
    repo.getPublicBySlug.mockResolvedValueOnce({
      slug: 'plain-abc123',
      kind: 'recipe',
      title: 'Plain',
      snapshot: { kind: 'recipe', title: 'Plain', items: [] },
    });
    const res = await app.request('/api/published/plain-abc123/jsonld');
    expect(await res.json()).not.toHaveProperty('image');
  });
});

// ---------------------------------------------------------------------------
// Import copies the photos too (recipe photos plan, P.9b; decision 8, A2)
// ---------------------------------------------------------------------------

describe('importing a published recipe copies its photos', () => {
  const URL = '/api/budgets/b2/import';
  const withPhotos = {
    id: 'pub9',
    snapshot: {
      kind: 'recipe',
      title: 'Stew',
      items: [{ nm: 'beef', qty: 1 }],
      images: [photo(IMG_A, 0, true), photo(IMG_B, 1)],
    },
  };

  it('reads from the PUBLISHED prefix, never the publisher budget', async () => {
    // Reading the publisher's budget-scoped objects would be a cross-budget read
    // primitive, and would break the moment they unpublished or deleted.
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    const res = await app.request(URL, json({ slug: 'stew-abc123' }));
    expect(res.status).toBe(201);
    expect(downloaded).toEqual([
      `published/pub9/${IMG_A}.jpg`,
      `published/pub9/${IMG_A}_thumb.jpg`,
      `published/pub9/${IMG_B}.jpg`,
      `published/pub9/${IMG_B}_thumb.jpg`,
    ]);
    expect(downloaded.every((p) => !p.startsWith('recipes/'))).toBe(true);
  });

  it('writes into the IMPORTER budget under NEW image ids', async () => {
    // New ids because the id is the primary key: reusing the published one
    // would collide the moment anyone imported the same recipe twice.
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    await app.request(URL, json({ slug: 'stew-abc123' }));

    expect(uploaded).toHaveLength(2);
    for (const paths of uploaded) {
      expect(paths.imagePath).toMatch(
        /^recipes\/b2\/new-recipe\/[0-9a-f-]{36}\.jpg$/,
      );
      expect(paths.imagePath).not.toContain(IMG_A);
      expect(paths.imagePath).not.toContain(IMG_B);
    }
    expect(uploaded[0].imagePath).not.toBe(uploaded[1].imagePath);
  });

  it('inserts the importer own rows, carrying the snapshot dimensions', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    await app.request(URL, json({ slug: 'stew-abc123' }));

    expect(imageRepo.insert).toHaveBeenCalledTimes(2);
    const [pgUserId, budgetId, recipeId, input] = imageRepo.insert.mock
      .calls[0] as unknown[];
    expect(pgUserId).toBe(PG_USER_ID);
    expect(budgetId).toBe('b2');
    expect(recipeId).toBe('new-recipe');
    expect(input).toMatchObject({ width: 1200, height: 900 });
    // sha256 and byte count come from the bytes actually copied, not the
    // snapshot, which deliberately carries neither.
    expect((input as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((input as { bytes: number }).bytes).toBeGreaterThan(0);
  });

  it('never re-moderates: the route pulls in no moderation code at all', async () => {
    // Every photo passed SafeSearch and Gemini at the publisher's upload, and
    // moderation gates the ROW, so re-running it would bill the platform twice
    // for the same verdict (decision 8).
    //
    // Asserted against the SOURCE rather than by counting calls on a mock.
    // Counting would mean `mock.module`-ing recipe-photo-moderation.service,
    // which Bun applies process-wide: it would then replace the real module for
    // that service's OWN unit test later in the same run. That has bitten this
    // repo twice and is a locked decision. A source assertion has no blast
    // radius and still fails loudly the moment someone wires moderation in.
    const src = await readFile(
      join(import.meta.dir, '..', 'publishing.ts'),
      'utf8',
    );
    expect(src).not.toContain('recipe-photo-moderation');
    expect(src).not.toContain('moderateRecipePhoto');
  });

  it('still returns 201 with the recipe when a photo fails to copy', async () => {
    // Re-importing would create a SECOND recipe, so failing the request would
    // push the user into duplicating what they asked for. Publishing can 500
    // because re-publishing is idempotent; importing cannot.
    downloadFails = true;
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    const res = await app.request(URL, json({ slug: 'stew-abc123' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ kind: 'recipe', id: 'new-recipe' });
    expect(imageRepo.insert).not.toHaveBeenCalled();
  });

  it('compensates by deleting the objects when the row insert fails', async () => {
    // Objects first, row second: a reclaimable orphan beats a row pointing at
    // nothing, but only if the failure path actually cleans up.
    repo.getBySlugWithId.mockResolvedValueOnce(withPhotos);
    imageRepo.insert.mockRejectedValue(new Error('cap reached'));
    const res = await app.request(URL, json({ slug: 'stew-abc123' }));
    expect(res.status).toBe(201);
    expect(deletedObjects.flat()).toHaveLength(4); // both variants, both photos
  });

  it('copies nothing for a published recipe with no photos', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce({
      id: 'pub9',
      snapshot: { kind: 'recipe', title: 'Plain', items: [] },
    });
    await app.request(URL, json({ slug: 'plain-abc123' }));
    expect(downloaded).toEqual([]);
    expect(imageRepo.insert).not.toHaveBeenCalled();
  });

  it('copies nothing when a LIST is imported', async () => {
    repo.getBySlugWithId.mockResolvedValueOnce({
      id: 'pubL',
      snapshot: { kind: 'list', title: 'L', items: [{ nm: 'milk', qty: 1 }] },
    });
    const res = await app.request(URL, json({ slug: 'l-abc123' }));
    expect(res.status).toBe(201);
    expect(downloaded).toEqual([]);
  });
});
