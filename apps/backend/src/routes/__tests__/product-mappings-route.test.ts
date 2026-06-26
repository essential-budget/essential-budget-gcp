/**
 * In-process HTTP tests for the product-mapping routes (no running server, no
 * DB): the Hono handlers run with auth/access-control and the repository stubbed
 * via bun:test mock.module. Covers the wiring the DB-direct integration test does
 * not: the Zod 400 on a malformed upsert, the 404 when the target Item is not in
 * the budget (repo returns null), and the idempotent delete success shape.
 */

import { describe, it, expect, beforeEach, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3457';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';

const repo = {
  getMappings: mock(async () => [] as unknown[]),
  upsertMapping: mock(async () => null as unknown),
  upsertMany: mock(async () => ({ mappings: [], skipped: [] }) as unknown),
  deleteMapping: mock(async () => true),
  reassignAllForItem: mock(async () => null as unknown),
};
// Controllable gates for the premium AI suggest route (Step 6).
const isPremium = { value: true };
const rateLimitAllowed = { value: true };
const suggestMock = mock(async () => [] as unknown[]);

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  requirePremium: async (c: Context, next: Next) => {
    if (!isPremium.value) {
      return c.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
          isPremium: false,
        },
        403,
      );
    }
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
mock.module('../../utils/rate-limiter', () => ({
  checkRateLimit: async () => ({
    allowed: rateLimitAllowed.value,
    remaining: 99,
    resetInSeconds: 86400,
  }),
  // A Proxy so any RATE_LIMITS.<KEY> access returns a config (keeps other
  // importers in the process working if this mock leaks).
  RATE_LIMITS: new Proxy(
    {},
    { get: () => ({ maxRequests: 100, windowSeconds: 86400 }) },
  ),
}));
mock.module('../../services/shopping/product-mapping-suggest.service', () => ({
  suggestProductMappings: suggestMock,
}));
mock.module('../../repositories', () => ({
  createProductMappingRepository: () => repo,
}));

const { default: productMappingsApp } = await import('../product-mappings');

const app = new Hono();
app.route('/api', productMappingsApp);

const B = '/api/budgets/b1/product-mappings';
const putJson = (body: unknown) => ({
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const postJson = (body: unknown) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => {
  Object.values(repo).forEach((m) => m.mockClear());
  repo.getMappings.mockResolvedValue([]);
  repo.upsertMapping.mockResolvedValue(null);
  repo.upsertMany.mockResolvedValue({ mappings: [], skipped: [] });
  repo.deleteMapping.mockResolvedValue(true);
  repo.reassignAllForItem.mockResolvedValue(null);
  suggestMock.mockClear();
  suggestMock.mockResolvedValue([]);
  isPremium.value = true;
  rateLimitAllowed.value = true;
});

describe('product-mappings route wiring', () => {
  it('GET returns the budget mappings', async () => {
    repo.getMappings.mockResolvedValueOnce([
      { id: 'm1', bgt: 'b1', prod: 'milk', taxonomyVer: 1, itemId: 'i1' },
    ]);
    const res = await app.request(B);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      mappings: [
        { id: 'm1', bgt: 'b1', prod: 'milk', taxonomyVer: 1, itemId: 'i1' },
      ],
    });
  });

  it('PUT upsert returns the saved mapping', async () => {
    repo.upsertMapping.mockResolvedValueOnce({
      id: 'm1',
      bgt: 'b1',
      prod: 'milk',
      itemId: 'i1',
      src: 'M',
      ver: 1,
    });
    const res = await app.request(B, putJson({ prod: 'milk', itemId: 'i1' }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { itemId: string }).itemId).toBe('i1');
    expect(repo.upsertMapping).toHaveBeenCalledTimes(1);
  });

  it('PUT upsert returns 404 when the target Item is not in the budget', async () => {
    repo.upsertMapping.mockResolvedValueOnce(null);
    const res = await app.request(
      B,
      putJson({ prod: 'milk', itemId: 'other' }),
    );
    expect(res.status).toBe(404);
  });

  it('PUT upsert rejects a malformed body with 400 (missing itemId)', async () => {
    const res = await app.request(B, putJson({ prod: 'milk' }));
    expect(res.status).toBe(400);
    expect(repo.upsertMapping).not.toHaveBeenCalled();
  });

  it('PUT upsert rejects an empty product with 400', async () => {
    const res = await app.request(B, putJson({ prod: '', itemId: 'i1' }));
    expect(res.status).toBe(400);
  });

  it('PUT bulk maps many and returns saved + skipped', async () => {
    repo.upsertMany.mockResolvedValueOnce({
      mappings: [
        { id: 'm1', bgt: 'b1', prod: 'milk', itemId: 'i1', src: 'M', ver: 1 },
      ],
      skipped: ['caviar'],
    });
    const res = await app.request(
      `${B}/bulk`,
      putJson({
        mappings: [
          { prod: 'milk', itemId: 'i1' },
          { prod: 'caviar', itemId: 'other' },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      mappings: [
        { id: 'm1', bgt: 'b1', prod: 'milk', itemId: 'i1', src: 'M', ver: 1 },
      ],
      skipped: ['caviar'],
    });
    expect(repo.upsertMany).toHaveBeenCalledTimes(1);
    expect(repo.upsertMapping).not.toHaveBeenCalled(); // not captured by single PUT
  });

  it('PUT bulk rejects an empty mappings list with 400 (Zod)', async () => {
    const res = await app.request(`${B}/bulk`, putJson({ mappings: [] }));
    expect(res.status).toBe(400);
    expect(repo.upsertMany).not.toHaveBeenCalled();
  });

  it('PUT bulk rejects a malformed row with 400 (missing itemId)', async () => {
    const res = await app.request(
      `${B}/bulk`,
      putJson({ mappings: [{ prod: 'milk' }] }),
    );
    expect(res.status).toBe(400);
    expect(repo.upsertMany).not.toHaveBeenCalled();
  });

  it('PUT bulk rejects more than 50 rows with 400', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => ({
      prod: `p${i}`,
      itemId: 'i1',
    }));
    const res = await app.request(`${B}/bulk`, putJson({ mappings: tooMany }));
    expect(res.status).toBe(400);
    expect(repo.upsertMany).not.toHaveBeenCalled();
  });

  it('PUT bulk returns 500 when the repository throws', async () => {
    repo.upsertMany.mockRejectedValueOnce(new Error('db down'));
    const res = await app.request(
      `${B}/bulk`,
      putJson({ mappings: [{ prod: 'milk', itemId: 'i1' }] }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to save product mappings',
    );
  });

  it('DELETE is idempotent success even when the repo reports no row', async () => {
    repo.deleteMapping.mockResolvedValueOnce(false);
    const res = await app.request(`${B}/m1`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  it('PUT reassign routes to the reassign handler and returns the count', async () => {
    repo.reassignAllForItem.mockResolvedValueOnce({ reassigned: 3 });
    const res = await app.request(
      `${B}/reassign`,
      putJson({ from: 'i1', to: 'i2' }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reassigned: 3 });
    expect(repo.reassignAllForItem).toHaveBeenCalledTimes(1);
    expect(repo.upsertMapping).not.toHaveBeenCalled(); // not captured by PUT upsert
  });

  it('PUT reassign returns 404 when access fails or an Item is absent', async () => {
    repo.reassignAllForItem.mockResolvedValueOnce(null);
    const res = await app.request(
      `${B}/reassign`,
      putJson({ from: 'i1', to: 'i2' }),
    );
    expect(res.status).toBe(404);
  });

  it('PUT reassign rejects reassigning an Item to itself with 400', async () => {
    const res = await app.request(
      `${B}/reassign`,
      putJson({ from: 'i1', to: 'i1' }),
    );
    expect(res.status).toBe(400);
    expect(repo.reassignAllForItem).not.toHaveBeenCalled();
  });

  it('PUT reassign rejects a missing field with 400', async () => {
    const res = await app.request(`${B}/reassign`, putJson({ from: 'i1' }));
    expect(res.status).toBe(400);
  });

  it('POST suggest returns the AI suggestions for a premium user', async () => {
    suggestMock.mockResolvedValueOnce([
      { prod: 'milk', itemId: 'it1', confidence: 0.9 },
    ]);
    const res = await app.request(
      `${B}/suggest`,
      postJson({ products: [{ prod: 'milk', nm: 'Whole Milk' }] }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      suggestions: [{ prod: 'milk', itemId: 'it1', confidence: 0.9 }],
    });
    expect(suggestMock).toHaveBeenCalledTimes(1);
  });

  it('POST suggest returns 403 for a free (non-premium) user', async () => {
    isPremium.value = false;
    const res = await app.request(
      `${B}/suggest`,
      postJson({ products: [{ prod: 'milk', nm: 'Whole Milk' }] }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(
      'SUBSCRIPTION_REQUIRED',
    );
    expect(suggestMock).not.toHaveBeenCalled(); // gate stops before the model
  });

  it('POST suggest returns 429 when the daily rate limit is hit', async () => {
    rateLimitAllowed.value = false;
    const res = await app.request(
      `${B}/suggest`,
      postJson({ products: [{ prod: 'milk', nm: 'Whole Milk' }] }),
    );
    expect(res.status).toBe(429);
    expect(suggestMock).not.toHaveBeenCalled();
  });

  it('POST suggest rejects an empty product list with 400 (Zod)', async () => {
    const res = await app.request(`${B}/suggest`, postJson({ products: [] }));
    expect(res.status).toBe(400);
    expect(suggestMock).not.toHaveBeenCalled();
  });
});
