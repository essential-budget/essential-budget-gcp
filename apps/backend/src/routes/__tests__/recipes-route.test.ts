/**
 * In-process HTTP tests for the recipe routes (no running server, no DB): the
 * Hono handlers run with auth/access-control and the repository stubbed via
 * bun:test mock.module. Covers the wiring the DB-direct integration tests do not:
 * success shapes, the 404 shapes, Zod 400s, idempotent delete, the 409
 * version-conflict mapping, and every error->500 path.
 *
 * The detail endpoint runs the REAL recipe-pricing composer over an EMPTY
 * ingredient list, which short-circuits to a zeroed cost without touching the
 * DB - so this file does not mock the composer (a bun mock.module is
 * process-global and would leak a stub into the composer's own unit test). The
 * priced (non-empty) composer path is covered by recipe-pricing.service.test.ts
 * and integration-tests/recipe-detail.test.ts.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3459';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

const repo = {
  getRecipes: mock(async () => [] as unknown[]),
  getRecipeById: mock(async () => null as unknown),
  getIngredients: mock(async () => [] as unknown[]),
  createRecipe: mock(async () => null as unknown),
  updateRecipe: mock(async () => null as unknown),
  deleteRecipe: mock(async () => true),
  replaceIngredients: mock(async () => null as unknown),
  searchRecipes: mock(async () => [] as unknown[]),
};

// The import-url route fetches an external page and rate-limits; both seams are
// faked so the route test stays hermetic (no network, no Redis). The PARSER is
// pure and runs for real over the returned fixture HTML, which is the point of
// the route test: prove the fetch -> parse -> create+replace -> 201 wiring.
//
// The outbound fetch is injected through the route's `recipeImportDeps` holder
// (wired below), NOT mocked via bun's process-global `mock.module`: mocking that
// module would strip its other real exports (the SSRF classifiers) for the
// unrelated unit test that runs in the SAME `bun test` process, and an `afterAll`
// restore does not reliably reinstate a module-level fn for a later file (bun
// limitation). We import the REAL `RecipeFetchError` so the route's `instanceof`
// check matches the errors the test throws. The rate-limiter factory spreads the
// real module (so every RATE_LIMITS key survives a leak) and overrides only
// `checkRateLimit`; no in-glob test consumes the real one unmocked.
import { RecipeFetchError } from '../../services/shopping/recipe-url-fetch.service';
import * as realRateLimiter from '../../utils/rate-limiter';

// Every mock.module below spreads the real module and gates its overrides on
// this flag, delegating back to the real binding once this file's afterAll
// flips it. bun's mock.module is process-global with no unmock: a naked
// replacement here becomes the module (and the base other files' spreads
// capture) for the REST OF THE RUN, which is how this file's old barrel mock
// ({ createRecipeRepository } and nothing else) erased every repository
// factory for the services suites that load later (D-035).
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

const realAuth = { ...(await import('../../middleware/auth')) };
const realAccessControl = { ...(await import('../../utils/access-control')) };
const realBarrel = { ...(await import('../../repositories')) };
const realRecipeImageModule = {
  ...(await import('../../repositories/recipe-image.repository')),
};

const fetchRecipeHtml = mock(async () => '<html></html>');
const checkRateLimit = mock(async () => ({
  allowed: true,
  remaining: 59,
  resetInSeconds: 86400,
}));

mock.module('../../utils/rate-limiter', () => ({
  ...realRateLimiter,
  checkRateLimit: (
    ...args: Parameters<typeof realRateLimiter.checkRateLimit>
  ) =>
    routeMockActive
      ? checkRateLimit()
      : realRateLimiter.checkRateLimit(...args),
}));

const RECIPE_LD = (obj: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head></html>`;

// `requirePremium` is a real middleware (subscription check + DB). For the scan
// route's WIRING test we stub it pass-through so the success/422/429/500 paths
// run; the actual free-vs-premium 403 gate is enforced by this same middleware
// across the app (product-mappings/suggest precedent) and exercised by its own
// tests + the integration DB matrix. A `premiumGate` toggle lets one test assert
// the route is GATED (the middleware short-circuits with 403) without a real DB.
let premiumGate: 'allow' | 'deny' = 'allow';
mock.module('../../middleware/auth', () => ({
  ...realAuth,
  authMiddleware: async (c: Context, next: Next) => {
    if (!routeMockActive) return realAuth.authMiddleware(c, next);
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    if (!routeMockActive) return realAuth.requirePremium(c, next);
    if (premiumGate === 'deny') {
      return c.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
        },
        403,
      );
    }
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
mock.module('../../repositories', () => ({
  ...realBarrel,
  createRecipeRepository: (
    ...args: Parameters<typeof realBarrel.createRecipeRepository>
  ) =>
    routeMockActive
      ? (repo as unknown as ReturnType<
          typeof realBarrel.createRecipeRepository
        >)
      : realBarrel.createRecipeRepository(...args),
}));

// The photo routes and the detail read reach the image repository through its
// own module path, so it needs its own stub.
const imageRepo = {
  listByRecipe: mock(async () => [] as unknown[]),
  insert: mock(async () => null as unknown),
  remove: mock(async () => ({ deleted: true })),
  setPrimary: mock(async () => true),
};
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

const {
  default: recipesApp,
  recipeImportDeps,
  recipePhotoDeps,
} = await import('../recipes');
const { recipeScanDeps } = await import(
  '../../services/shopping/recipe-scan.service'
);
const { VersionConflictError, isVersionConflictError } = await import(
  '../../errors/version-conflict.error'
);

// The scan route's one I/O seam is the Gemini vision call; inject a fake so the
// route test is hermetic (no model). The PURE parse + map (recipe-scan.core)
// runs for real over the fake model JSON - the point of the route test is the
// gate -> rate-limit -> parse -> create+replace -> 201 wiring. Mirrors the
// import-url `recipeImportDeps` seam (process-global mock.module would strip the
// service's other real exports for the core unit test in the same bun process).
const callModel = mock(async () => '{}');
const realCallModel = recipeScanDeps.callModel;
recipeScanDeps.callModel = callModel as typeof realCallModel;
afterAll(() => {
  recipeScanDeps.callModel = realCallModel;
});

// Inject the fake fetch into the route's dependency holder (the real default is
// the SSRF-guarded network fetcher). No network is ever touched by this file.
const realFetchHtml = recipeImportDeps.fetchHtml;
recipeImportDeps.fetchHtml = fetchRecipeHtml as typeof realFetchHtml;
afterAll(() => {
  recipeImportDeps.fetchHtml = realFetchHtml;
});

// Wrap with the same onError mapping index.ts applies, so the 409 (version
// conflict) and the re-thrown HTTPException (AI-budget 429) paths are real.
const { HTTPException: HTTPExceptionClass } = await import(
  'hono/http-exception'
);
const app = new Hono();
app.onError((err, c) => {
  if (isVersionConflictError(err)) {
    return c.json(
      {
        error: err.message,
        code: err.code,
        currentVersion: err.currentVersion,
        currentData: err.currentData,
      },
      409,
    );
  }
  if (err instanceof HTTPExceptionClass) return err.getResponse();
  return c.json({ error: 'unhandled' }, 500);
});
app.route('/api', recipesApp);

const B = '/api/budgets/b1/recipes';
const json = (body: unknown, method = 'POST') => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  Object.values(repo).forEach((m) => m.mockClear());
  repo.getRecipes.mockResolvedValue([]);
  repo.getRecipeById.mockResolvedValue(null);
  repo.getIngredients.mockResolvedValue([]);
  repo.createRecipe.mockResolvedValue(null);
  repo.updateRecipe.mockResolvedValue(null);
  repo.deleteRecipe.mockResolvedValue(true);
  repo.replaceIngredients.mockResolvedValue(null);
  repo.searchRecipes.mockResolvedValue([]);
  fetchRecipeHtml.mockClear();
  fetchRecipeHtml.mockResolvedValue('<html></html>');
  checkRateLimit.mockClear();
  checkRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 59,
    resetInSeconds: 86400,
  });
  callModel.mockClear();
  callModel.mockResolvedValue('{}');
  premiumGate = 'allow';
});

describe('recipe route wiring', () => {
  it('GET list returns { recipes }', async () => {
    repo.getRecipes.mockResolvedValueOnce([{ id: 'r1', title: 'Pancakes' }]);
    const res = await app.request(B);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      recipes: [{ id: 'r1', title: 'Pancakes' }],
    });
  });

  it('GET list passes archived=true through to the repo', async () => {
    await app.request(`${B}?archived=true`);
    expect((repo.getRecipes.mock.calls[0] as unknown[])[2]).toBe(true);
  });

  it('GET list maps a repo error to 500', async () => {
    repo.getRecipes.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(B);
    expect(res.status).toBe(500);
  });

  it('routes /recipes/search to searchRecipes, NOT the :recipeId detail handler', async () => {
    repo.searchRecipes.mockResolvedValueOnce([{ id: 'r1', title: 'Pancakes' }]);
    const res = await app.request(`${B}/search?q=pan`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      recipes: [{ id: 'r1', title: 'Pancakes' }],
    });
    expect(repo.searchRecipes).toHaveBeenCalledTimes(1);
    expect(repo.getRecipeById).not.toHaveBeenCalled(); // 'search' not a recipe id
    expect((repo.searchRecipes.mock.calls[0] as unknown[])[2]).toBe('pan');
  });

  it('GET search maps a repo error to 500', async () => {
    repo.searchRecipes.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/search?q=x`);
    expect(res.status).toBe(500);
  });

  it('POST create returns 201 on success and 404 when access yields no row', async () => {
    repo.createRecipe.mockResolvedValueOnce({ id: 'r9', title: 'New' });
    const ok = await app.request(B, json({ title: 'New' }));
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ id: 'r9', title: 'New' });

    repo.createRecipe.mockResolvedValueOnce(null);
    const denied = await app.request(B, json({ title: 'New' }));
    expect(denied.status).toBe(404);
  });

  it('POST create rejects an invalid body with 400 (Zod)', async () => {
    const res = await app.request(B, json({ title: '' })); // min(1)
    expect(res.status).toBe(400);
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('POST create maps a repo error to 500', async () => {
    repo.createRecipe.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(B, json({ title: 'New' }));
    expect(res.status).toBe(500);
  });

  it('GET detail returns { recipe, ingredients, cost } (empty -> zeroed cost)', async () => {
    const recipe = { id: 'r1', title: 'Pancakes', ver: 1, serv: 4 };
    repo.getRecipeById.mockResolvedValueOnce(recipe);
    repo.getIngredients.mockResolvedValueOnce([]); // real composer short-circuits, no DB
    const res = await app.request(`${B}/r1`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      recipe: { id: string };
      ingredients: unknown[];
      cost: Record<string, unknown>;
    };
    expect(body.recipe).toEqual(recipe);
    expect(body.ingredients).toEqual([]);
    expect(body.cost).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      approxCount: 0,
      perServing: 0,
      cur: 'USD',
    });
    expect(repo.getIngredients).toHaveBeenCalledTimes(1);
  });

  it('GET detail returns 404 when the recipe is absent', async () => {
    repo.getRecipeById.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/r1`);
    expect(res.status).toBe(404);
    expect(repo.getIngredients).not.toHaveBeenCalled();
  });

  it('GET detail maps a repo error to 500', async () => {
    repo.getRecipeById.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/r1`);
    expect(res.status).toBe(500);
  });

  it('PUT update returns the updated recipe and 404 when absent', async () => {
    repo.updateRecipe.mockResolvedValueOnce({ id: 'r1', title: 'Renamed' });
    const ok = await app.request(`${B}/r1`, json({ title: 'Renamed' }, 'PUT'));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ id: 'r1', title: 'Renamed' });

    repo.updateRecipe.mockResolvedValueOnce(null);
    const missing = await app.request(`${B}/r1`, json({ title: 'X' }, 'PUT'));
    expect(missing.status).toBe(404);
  });

  it('PUT update rejects an invalid body with 400 (Zod)', async () => {
    const res = await app.request(`${B}/r1`, json({ title: '' }, 'PUT'));
    expect(res.status).toBe(400);
    expect(repo.updateRecipe).not.toHaveBeenCalled();
  });

  it('PUT update maps a VersionConflictError to 409 with currentVersion/currentData', async () => {
    repo.updateRecipe.mockImplementationOnce(() => {
      throw new VersionConflictError('stale', 7, { id: 'r1', ver: 7 });
    });
    const res = await app.request(
      `${B}/r1`,
      json({ title: 'Conflict', ver: 1 }, 'PUT'),
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { currentVersion: number };
    expect(body.currentVersion).toBe(7);
  });

  it('PUT update maps a generic repo error to 500', async () => {
    repo.updateRecipe.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/r1`, json({ title: 'X' }, 'PUT'));
    expect(res.status).toBe(500);
  });

  it('DELETE recipe is idempotent: always { success: true }', async () => {
    repo.deleteRecipe.mockResolvedValueOnce(false); // already gone
    const gone = await app.request(`${B}/r1`, { method: 'DELETE' });
    expect(gone.status).toBe(200);
    expect(await gone.json()).toEqual({ success: true });

    repo.deleteRecipe.mockResolvedValueOnce(true);
    const ok = await app.request(`${B}/r1`, { method: 'DELETE' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ success: true });
  });

  it('DELETE recipe maps a repo error to 500', async () => {
    repo.deleteRecipe.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/r1`, { method: 'DELETE' });
    expect(res.status).toBe(500);
  });

  it('PUT ingredients replaces and returns { ingredients }', async () => {
    repo.replaceIngredients.mockResolvedValueOnce([
      { id: 'i1', nm: 'milk', prod: 'milk' },
    ]);
    const res = await app.request(
      `${B}/r1/ingredients`,
      json({ ingredients: [{ nm: 'milk', qty: 2, unit: 'cup' }] }, 'PUT'),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ingredients: [{ id: 'i1', nm: 'milk', prod: 'milk' }],
    });
  });

  it('PUT ingredients returns 404 when the recipe is absent', async () => {
    repo.replaceIngredients.mockResolvedValueOnce(null);
    const res = await app.request(
      `${B}/r1/ingredients`,
      json({ ingredients: [] }, 'PUT'),
    );
    expect(res.status).toBe(404);
  });

  it('PUT ingredients rejects an invalid entry with 400 (Zod)', async () => {
    const res = await app.request(
      `${B}/r1/ingredients`,
      json({ ingredients: [{ qty: 1 }] }, 'PUT'), // missing required nm
    );
    expect(res.status).toBe(400);
    expect(repo.replaceIngredients).not.toHaveBeenCalled();
  });

  it('PUT ingredients maps a repo error to 500', async () => {
    repo.replaceIngredients.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(
      `${B}/r1/ingredients`,
      json({ ingredients: [] }, 'PUT'),
    );
    expect(res.status).toBe(500);
  });
});

describe('POST /recipes/import-url wiring', () => {
  const url = 'https://example.com/recipes/pancakes';

  it('routes /recipes/import-url to the importer, NOT the :recipeId detail handler', async () => {
    fetchRecipeHtml.mockResolvedValueOnce(
      RECIPE_LD({
        '@type': 'Recipe',
        name: 'Pancakes',
        recipeIngredient: ['2 cups flour', '2 eggs'],
        recipeInstructions: 'Mix and cook.',
      }),
    );
    repo.createRecipe.mockResolvedValueOnce({ id: 'r9', title: 'Pancakes' });
    repo.replaceIngredients.mockResolvedValueOnce([{ id: 'i1' }, { id: 'i2' }]);
    repo.getRecipeById.mockResolvedValueOnce({
      id: 'r9',
      title: 'Pancakes',
      ver: 2,
    });

    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'r9', title: 'Pancakes', ver: 2 });
    // The static segment never hit the :recipeId detail composer.
    expect(repo.getIngredients).not.toHaveBeenCalled();
    // Fetch -> create -> replace-ingredients all ran, in that order.
    expect(fetchRecipeHtml).toHaveBeenCalledTimes(1);
    expect(repo.createRecipe).toHaveBeenCalledTimes(1);
    const createArg = (repo.createRecipe.mock.calls[0] as unknown[])[2] as {
      title: string;
      srcUrl: string;
    };
    expect(createArg.title).toBe('Pancakes');
    expect(createArg.srcUrl).toBe(url); // provenance stored
    expect(repo.replaceIngredients).toHaveBeenCalledTimes(1);
    const ingArg = (
      repo.replaceIngredients.mock.calls[0] as unknown[]
    )[3] as unknown[];
    expect(ingArg).toHaveLength(2);
  });

  it('falls back to the created header when the post-replace refetch is null', async () => {
    // The handler refetches the header (its version reflects the ingredient
    // replace); if that read returns null, it returns the originally-created row.
    fetchRecipeHtml.mockResolvedValueOnce(
      RECIPE_LD({
        '@type': 'Recipe',
        name: 'Salt',
        recipeIngredient: ['salt'],
      }),
    );
    repo.createRecipe.mockResolvedValueOnce({ id: 'r1', title: 'Salt' });
    repo.replaceIngredients.mockResolvedValueOnce([{ id: 'i1' }]);
    repo.getRecipeById.mockResolvedValueOnce(null); // falls back to the created row
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'r1', title: 'Salt' });
  });

  it('returns 422 when the page has no machine-readable recipe', async () => {
    fetchRecipeHtml.mockResolvedValueOnce('<html>no recipe here</html>');
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('no_recipe_found');
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('maps a blocked fetch (bad scheme/host) to 400', async () => {
    fetchRecipeHtml.mockRejectedValueOnce(
      new RecipeFetchError('That address cannot be imported.', true),
    );
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(400);
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('maps a reachable-but-failed fetch to 422', async () => {
    fetchRecipeHtml.mockRejectedValueOnce(
      new RecipeFetchError('Could not reach that page.', false),
    );
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(422);
  });

  it('maps an unexpected fetch throw to 500', async () => {
    fetchRecipeHtml.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(500);
  });

  it('returns 404 when the budget is not found (createRecipe yields null)', async () => {
    fetchRecipeHtml.mockResolvedValueOnce(
      RECIPE_LD({ '@type': 'Recipe', name: 'X', recipeIngredient: ['salt'] }),
    );
    repo.createRecipe.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(404);
  });

  it('returns 429 when rate-limited (no fetch attempted)', async () => {
    checkRateLimit.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetInSeconds: 100,
    });
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(429);
    expect(fetchRecipeHtml).not.toHaveBeenCalled();
  });

  it('rejects an invalid URL body with 400 (Zod) before fetching', async () => {
    const res = await app.request(
      `${B}/import-url`,
      json({ url: 'not-a-url' }),
    );
    expect(res.status).toBe(400);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(fetchRecipeHtml).not.toHaveBeenCalled();
  });

  it('maps a repo error during save to 500', async () => {
    fetchRecipeHtml.mockResolvedValueOnce(
      RECIPE_LD({ '@type': 'Recipe', name: 'X', recipeIngredient: ['salt'] }),
    );
    repo.createRecipe.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/import-url`, json({ url }));
    expect(res.status).toBe(500);
  });
});

describe('POST /recipes/scan wiring (PREMIUM, AI)', () => {
  const goodScan = JSON.stringify({
    title: 'Pancakes',
    instructions: 'Mix and cook.',
    servings: 4,
    prepMinutes: 5,
    cookMinutes: 10,
    ingredients: [
      { raw: '2 cups flour', name: 'flour', quantity: 2, unit: 'cup' },
      { raw: '2 eggs', name: 'eggs', quantity: 2, unit: null },
    ],
    confidence: 0.9,
  });
  const img = { imageBase64: 'x'.repeat(200) };

  it('routes /recipes/scan to the scanner, NOT the :recipeId detail handler', async () => {
    callModel.mockResolvedValueOnce(goodScan);
    repo.createRecipe.mockResolvedValueOnce({ id: 'r9', title: 'Pancakes' });
    repo.replaceIngredients.mockResolvedValueOnce([{ id: 'i1' }, { id: 'i2' }]);
    repo.getRecipeById.mockResolvedValueOnce({
      id: 'r9',
      title: 'Pancakes',
      ver: 2,
    });

    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'r9', title: 'Pancakes', ver: 2 });
    // The static "scan" segment never hit the :recipeId detail composer.
    expect(repo.getIngredients).not.toHaveBeenCalled();
    // Model -> create -> replace-ingredients ran in order; rate limit checked.
    expect(checkRateLimit).toHaveBeenCalledTimes(1);
    expect(callModel).toHaveBeenCalledTimes(1);
    // The image flows through to the model as an image source.
    const callArg = (callModel.mock.calls[0] as unknown[])[0] as {
      source: { kind: string; imageBase64?: string };
      firebaseUid: string;
    };
    expect(callArg.source.kind).toBe('image');
    expect(callArg.firebaseUid).toBe('fb-uid'); // SSE routing id
    // The parsed recipe is persisted via the shared authoring path.
    const createArg = (repo.createRecipe.mock.calls[0] as unknown[])[2] as {
      title: string;
      srcUrl?: string;
    };
    expect(createArg.title).toBe('Pancakes');
    expect(createArg.srcUrl).toBeUndefined(); // a scan has no source URL
    const ingArg = (
      repo.replaceIngredients.mock.calls[0] as unknown[]
    )[3] as unknown[];
    expect(ingArg).toHaveLength(2);
  });

  it('accepts a PDF source and forwards it as a pdf to the model', async () => {
    callModel.mockResolvedValueOnce(goodScan);
    repo.createRecipe.mockResolvedValueOnce({ id: 'r1', title: 'Pancakes' });
    repo.replaceIngredients.mockResolvedValueOnce([{ id: 'i1' }]);
    const res = await app.request(
      `${B}/scan`,
      json({ pdfBase64: 'p'.repeat(200) }),
    );
    expect(res.status).toBe(201);
    const callArg = (callModel.mock.calls[0] as unknown[])[0] as {
      source: { kind: string };
    };
    expect(callArg.source.kind).toBe('pdf');
  });

  it('is GATED by requirePremium: a free user gets 403, no model call', async () => {
    premiumGate = 'deny';
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(403);
    expect(callModel).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it('rejects a body with neither image nor PDF with 400 (Zod)', async () => {
    const res = await app.request(`${B}/scan`, json({}));
    expect(res.status).toBe(400);
    expect(callModel).not.toHaveBeenCalled();
  });

  it('returns 422 when the model finds no usable recipe (no persist)', async () => {
    callModel.mockResolvedValueOnce(
      JSON.stringify({
        title: null,
        instructions: null,
        servings: null,
        prepMinutes: null,
        cookMinutes: null,
        ingredients: [],
        confidence: 0.1,
      }),
    );
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('no_recipe_found');
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('returns 422 when the model output is unparseable (no persist)', async () => {
    callModel.mockResolvedValueOnce('not json at all');
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('parse_failed');
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('returns 429 when rate-limited (no model call)', async () => {
    checkRateLimit.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetInSeconds: 600,
    });
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(429);
    expect(callModel).not.toHaveBeenCalled();
  });

  it('propagates an AI budget 429 (HTTPException) from the model call', async () => {
    const { HTTPException } = await import('hono/http-exception');
    callModel.mockImplementationOnce(() => {
      throw new HTTPException(429, { message: 'AI budget exceeded' });
    });
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(429);
    expect(repo.createRecipe).not.toHaveBeenCalled();
  });

  it('returns 404 when the budget is not found (createRecipe yields null)', async () => {
    callModel.mockResolvedValueOnce(goodScan);
    repo.createRecipe.mockResolvedValueOnce(null);
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(404);
  });

  it('maps an unexpected model/save error to 500', async () => {
    callModel.mockRejectedValueOnce(new Error('boom'));
    const res = await app.request(`${B}/scan`, json(img));
    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// Recipe photos (recipe photos plan, slice P.6)
// ---------------------------------------------------------------------------

describe('recipe photo routes', () => {
  const IMG = `${B}/r1/images`;
  const BODY = {
    imageBase64: 'a'.repeat(200),
    mimeType: 'image/jpeg' as const,
  };
  const post = () =>
    app.request(IMG, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(BODY),
    });

  const processed = {
    imageBuffer: Buffer.from('img'),
    thumbnailBuffer: Buffer.from('thumb'),
    sha256: 'a'.repeat(64),
    width: 800,
    height: 600,
    bytes: 3,
    mimeType: 'image/jpeg' as const,
  };

  beforeEach(() => {
    premiumGate = 'allow';
    // Call counts leak between tests otherwise: mockResolvedValue replaces the
    // implementation but keeps the history, so a "was never called" assertion
    // sees the previous test's call.
    imageRepo.listByRecipe.mockClear();
    imageRepo.insert.mockClear();
    imageRepo.remove.mockClear();
    imageRepo.setPrimary.mockClear();
    imageRepo.listByRecipe.mockResolvedValue([]);
    imageRepo.insert.mockResolvedValue({ id: 'img-1', prim: true });
    imageRepo.remove.mockResolvedValue({ deleted: true });
    imageRepo.setPrimary.mockResolvedValue(true);
    repo.getRecipeById.mockResolvedValue({ id: 'r1', title: 'Soup', ver: 1 });
    repo.getIngredients.mockResolvedValue([]);
    recipePhotoDeps.processRecipePhoto = mock(async () => processed) as never;
    recipePhotoDeps.moderate = mock(async () => ({ ok: true })) as never;
    recipePhotoDeps.uploadObjectPair = mock(async () => undefined) as never;
    recipePhotoDeps.downloadObject = mock(async () =>
      Buffer.from('bytes'),
    ) as never;
    recipePhotoDeps.deleteObjects = mock(async () => undefined) as never;
    checkRateLimit.mockResolvedValue({
      allowed: true,
      remaining: 39,
      resetInSeconds: 86400,
    });
  });

  it('uploads a photo', async () => {
    const res = await post();
    expect(res.status).toBe(201);
    expect(((await res.json()) as { accepted: boolean }).accepted).toBe(true);
    expect(recipePhotoDeps.uploadObjectPair).toHaveBeenCalled();
    expect(imageRepo.insert).toHaveBeenCalled();
  });

  it('is PREMIUM gated on upload', async () => {
    premiumGate = 'deny';
    expect((await post()).status).toBe(403);
  });

  it('does NOT gate viewing on premium', async () => {
    // A free collaborator in a Premium owner's budget must still see photos.
    premiumGate = 'deny';
    imageRepo.listByRecipe.mockResolvedValue([{ id: 'img-1' }]);
    const res = await app.request(`${IMG}/img-1/thumb`);
    expect(res.status).toBe(200);
  });

  it('refuses a moderation rejection and stores NOTHING', async () => {
    // The assertion that matters most: a refused photo must leave no object and
    // no row, or moderation is decorative.
    recipePhotoDeps.moderate = mock(async () => ({
      ok: false,
      message: 'We could not use that picture. Please try a different one.',
      cause: 'not_food',
    })) as never;

    const res = await post();
    // 200, NOT a 4xx. The request was processed correctly and the answer was
    // no. An error status makes the browser log a failed resource and the
    // client dress an ordinary outcome as a system failure.
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accepted: boolean; message: string };
    expect(body.accepted).toBe(false);
    expect(body.message).toContain('try a different one');
    expect(recipePhotoDeps.uploadObjectPair).not.toHaveBeenCalled();
    expect(imageRepo.insert).not.toHaveBeenCalled();
  });

  it('moderates BEFORE writing any object', async () => {
    const order: string[] = [];
    recipePhotoDeps.moderate = mock(async () => {
      order.push('moderate');
      return { ok: true };
    }) as never;
    recipePhotoDeps.uploadObjectPair = mock(async () => {
      order.push('upload');
    }) as never;

    await post();
    expect(order).toEqual(['moderate', 'upload']);
  });

  it('returns the generic refusal message, never the cause', async () => {
    recipePhotoDeps.moderate = mock(async () => ({
      ok: false,
      message: 'We could not use that picture. Please try a different one.',
      cause: 'safesearch_blocked',
    })) as never;

    const body = (await (await post()).json()) as { message: string };
    expect(body.message).not.toContain('safesearch');
    expect(body.message).toContain('try a different one');
  });

  it('rate limits with 429', async () => {
    checkRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      resetInSeconds: 3600,
    });
    const res = await post();
    expect(res.status).toBe(429);
    // The limit precedes moderation, so a throttled upload buys no AI calls.
    expect(recipePhotoDeps.moderate).not.toHaveBeenCalled();
  });

  it('compensates the object when the row insert fails', async () => {
    // Storage is written first, so a failed insert must delete what it wrote or
    // the object is orphaned with nothing pointing at it.
    imageRepo.insert.mockRejectedValueOnce(new Error('boom'));
    // The route re-throws to the global error handler, which turns it into a
    // 500. The compensating delete must already have run by then.
    expect((await post()).status).toBe(500);
    expect(recipePhotoDeps.deleteObjects).toHaveBeenCalled();
  });

  it('compensates and 404s when the recipe vanished before the insert', async () => {
    // insert returns null when the row lock finds nothing, which means the
    // recipe was deleted between the read above and the write. The object is
    // already in storage by then, so it has to be cleaned up.
    imageRepo.insert.mockResolvedValueOnce(null);
    const res = await post();
    expect(res.status).toBe(404);
    expect(recipePhotoDeps.deleteObjects).toHaveBeenCalled();
  });

  it('maps the cap to 409 and still compensates', async () => {
    const { RecipeImageCapError } = await import(
      '../../repositories/recipe-image.repository'
    );
    imageRepo.insert.mockRejectedValueOnce(new RecipeImageCapError(10));
    const res = await post();
    expect(res.status).toBe(409);
    expect(recipePhotoDeps.deleteObjects).toHaveBeenCalled();
  });

  it('rejects an unprocessable image with 400', async () => {
    recipePhotoDeps.processRecipePhoto = mock(async () => {
      throw new Error('unreadable');
    }) as never;
    expect((await post()).status).toBe(400);
    expect(recipePhotoDeps.moderate).not.toHaveBeenCalled();
  });

  it('delegates the delete WHOLE to the repository and deletes nothing inline', async () => {
    // The enqueue moved into the repository's transaction (P.9a review), so the
    // route's job is only to hand over the authorized ids. It must still never
    // delete an object inline: the row is gone either way, and a failed inline
    // delete would orphan the object with nothing left pointing at it.
    // The enqueue itself is proven in recipe-image.repository.test.ts.
    const res = await app.request(`${IMG}/img-1`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(imageRepo.remove).toHaveBeenCalledWith(
      PG_USER_ID,
      'b1',
      'r1',
      'img-1',
    );
    expect(recipePhotoDeps.deleteObjects).not.toHaveBeenCalled();
  });

  it('delete is idempotent when the row was already gone', async () => {
    imageRepo.remove.mockResolvedValue({ deleted: false });
    const res = await app.request(`${IMG}/img-1`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(recipePhotoDeps.deleteObjects).not.toHaveBeenCalled();
  });

  it('sets a primary, and 404s for one that is not there', async () => {
    expect(
      (await app.request(`${IMG}/img-1/primary`, { method: 'PUT' })).status,
    ).toBe(200);
    imageRepo.setPrimary.mockResolvedValue(false);
    expect(
      (await app.request(`${IMG}/img-9/primary`, { method: 'PUT' })).status,
    ).toBe(404);
  });

  it('serves bytes only for an image that belongs to THIS recipe', async () => {
    // The membership check is what stops a crafted id reaching another
    // recipe's object, because the path is derived from the ids in the URL.
    imageRepo.listByRecipe.mockResolvedValue([{ id: 'img-1' }]);
    expect((await app.request(`${IMG}/img-1/image`)).status).toBe(200);
    expect((await app.request(`${IMG}/other-id/image`)).status).toBe(404);
    expect(recipePhotoDeps.downloadObject).toHaveBeenCalledTimes(1);
  });

  it('sends private, immutable cache headers', async () => {
    imageRepo.listByRecipe.mockResolvedValue([{ id: 'img-1' }]);
    const res = await app.request(`${IMG}/img-1/image`);
    expect(res.headers.get('Cache-Control')).toBe(
      'private, max-age=86400, immutable',
    );
    expect(res.headers.get('Content-Type')).toBe('image/jpeg');
  });

  it('rejects an unknown variant', async () => {
    imageRepo.listByRecipe.mockResolvedValue([{ id: 'img-1' }]);
    expect((await app.request(`${IMG}/img-1/original`)).status).toBe(400);
  });

  it('404s a missing object instead of 500ing', async () => {
    imageRepo.listByRecipe.mockResolvedValue([{ id: 'img-1' }]);
    recipePhotoDeps.downloadObject = mock(async () => {
      throw new Error('gone');
    }) as never;
    expect((await app.request(`${IMG}/img-1/thumb`)).status).toBe(404);
  });
});
