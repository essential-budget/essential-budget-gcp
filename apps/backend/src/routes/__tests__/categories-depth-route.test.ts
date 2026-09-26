/**
 * In-process HTTP tests for the category nesting-depth guard (no running
 * server, no DB): the Hono handlers run with auth/access-control and the
 * category repository stubbed via bun:test mock.module.
 *
 * Categories are two levels deep. The UI enforced that
 * (CategoriesView MAX_CATEGORY_LEVEL = 2, "Only two category levels are
 * supported.") but the API did not, so any client could build a third level
 * that no screen can render or edit back out. These tests lock the guard on
 * both write paths.
 *
 * The same harness also covers the delete route (bug batch R013): its query
 * validation and the mapping of the repository's typed refusals to status
 * codes. They live here because bun's module mock of the category repository
 * is process-wide, so a second file mocking it would collide with this one.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import {
  CategoryHasSubcategoriesError,
  CategoryReplacementRequiredError,
  InvalidReplacementCategoryError,
} from '../../errors/category.errors';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// bun's mock.module is PROCESS-GLOBAL and cannot be reliably un-registered;
// capture the real bindings as VALUES and delegate back once this file's
// tests finish, so later files in the same run get the real implementations.
const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateCategoryRepository = realRepos.createCategoryRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const TOP = '33333333-3333-4333-8333-333333333333';
const CHILD = '44444444-4444-4444-8444-444444444444';
const OTHER_TOP = '55555555-5555-4555-8555-555555555555';

type StoredCategory = { id: string; nm: string; typ: string; par?: string };

const categoryTree: StoredCategory[] = [
  { id: TOP, nm: 'Food', typ: 'E' },
  { id: CHILD, nm: 'Groceries', typ: 'E', par: TOP },
  { id: OTHER_TOP, nm: 'Housing', typ: 'E' },
];

const categoryRepo = {
  findByBudgetId: mock(async (): Promise<StoredCategory[]> => categoryTree),
  create: mock(async (): Promise<unknown> => ({ id: 'new-cat', nm: 'New' })),
  update: mock(async (): Promise<unknown> => ({ id: CHILD, nm: 'Groceries' })),
  delete: mock(async (): Promise<void> => {}),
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
    c.set('budgetId', BUDGET);
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: async (cb: (tx: unknown) => unknown) =>
    cb(() => Promise.resolve([])),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));

mock.module('../../utils/resource-limits', () => ({
  checkResourceLimit: async () => ({ allowed: true, used: 3, limit: 250 }),
}));

const delegatingCategoryFactory = (
  ...args: Parameters<typeof realCreateCategoryRepository>
) =>
  routeMockActive
    ? (categoryRepo as unknown as ReturnType<
        typeof realCreateCategoryRepository
      >)
    : realCreateCategoryRepository(...args);

mock.module('../../repositories', () => ({
  ...realBarrel,
  createCategoryRepository: delegatingCategoryFactory,
}));

const { default: categoriesApp } = await import('../categories');

const app = new Hono();
app.route('/api', categoriesApp);

beforeEach(() => {
  categoryRepo.findByBudgetId.mockClear();
  categoryRepo.findByBudgetId.mockResolvedValue(categoryTree);
  categoryRepo.create.mockClear();
  categoryRepo.update.mockClear();
  categoryRepo.delete.mockReset();
  categoryRepo.delete.mockResolvedValue(undefined);
});

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('POST /budgets/:budgetId/categories nesting depth', () => {
  it('rejects a category parented under a subcategory', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories`,
      json('POST', { nm: 'Produce', typ: 'E', par: CHILD }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Categories can only be nested two levels deep.',
    });
    expect(categoryRepo.create).not.toHaveBeenCalled();
  });

  it('rejects a category parented under an id that is not in the budget', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories`,
      json('POST', { nm: 'Produce', typ: 'E', par: 'not-in-this-budget' }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Parent category not found.' });
    expect(categoryRepo.create).not.toHaveBeenCalled();
  });

  it('allows a subcategory under a top-level category', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories`,
      json('POST', { nm: 'Produce', typ: 'E', par: TOP }),
    );

    expect(res.status).toBe(201);
    expect(categoryRepo.create).toHaveBeenCalled();
  });

  it('allows a top-level category with no parent', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories`,
      json('POST', { nm: 'Pets', typ: 'E' }),
    );

    expect(res.status).toBe(201);
    expect(categoryRepo.create).toHaveBeenCalled();
  });
});

describe('PUT /budgets/:budgetId/categories/:id nesting depth', () => {
  it('rejects moving a category under a subcategory', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories/${OTHER_TOP}`,
      json('PUT', { par: CHILD }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Categories can only be nested two levels deep.',
    });
    expect(categoryRepo.update).not.toHaveBeenCalled();
  });

  it('rejects nesting a category that has subcategories of its own', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories/${TOP}`,
      json('PUT', { par: OTHER_TOP }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "Move or delete this category's subcategories before nesting it.",
    });
    expect(categoryRepo.update).not.toHaveBeenCalled();
  });

  it('rejects making a category its own parent', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories/${OTHER_TOP}`,
      json('PUT', { par: OTHER_TOP }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'A category cannot be its own parent.',
    });
    expect(categoryRepo.update).not.toHaveBeenCalled();
  });

  it('allows moving a childless category under a top-level category', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories/${OTHER_TOP}`,
      json('PUT', { par: TOP }),
    );

    expect(res.status).toBe(200);
    expect(categoryRepo.update).toHaveBeenCalled();
  });

  it('leaves edits that do not touch the parent alone', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/categories/${CHILD}`,
      json('PUT', { nm: 'Grocery Shopping' }),
    );

    expect(res.status).toBe(200);
    expect(categoryRepo.findByBudgetId).not.toHaveBeenCalled();
    expect(categoryRepo.update).toHaveBeenCalled();
  });
});

describe('DELETE /budgets/:budgetId/categories/:id (R013)', () => {
  const del = (query = '') =>
    app.request(`/api/budgets/${BUDGET}/categories/${TOP}${query}`, {
      method: 'DELETE',
    });

  it('passes the route budget and the validated replacement to the repository', async () => {
    const res = await del(`?replacementCategoryId=${OTHER_TOP}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(categoryRepo.delete).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      TOP,
      OTHER_TOP,
    );
  });

  it('deletes with no replacement when none is given', async () => {
    const res = await del();
    expect(res.status).toBe(200);
    expect(categoryRepo.delete).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      TOP,
      undefined,
    );
  });

  it('rejects a replacement id that is not a UUID before touching the repository', async () => {
    const res = await del('?replacementCategoryId=not-a-uuid');
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid input',
    );
    expect(categoryRepo.delete).not.toHaveBeenCalled();
  });

  it.each([
    [
      new CategoryReplacementRequiredError(2),
      409,
      'CATEGORY_REPLACEMENT_REQUIRED',
    ],
    [
      new InvalidReplacementCategoryError(),
      400,
      'INVALID_REPLACEMENT_CATEGORY',
    ],
    [new CategoryHasSubcategoriesError(), 409, 'CATEGORY_HAS_SUBCATEGORIES'],
  ])('maps %p to its status and code', async (error, status, code) => {
    categoryRepo.delete.mockRejectedValue(error);
    const res = await del();
    expect(res.status).toBe(status);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe(code);
    expect(body.error).toBe(error.message);
  });

  it('includes the flow count when a replacement is required', async () => {
    categoryRepo.delete.mockRejectedValue(
      new CategoryReplacementRequiredError(2),
    );
    const res = await del();
    expect(((await res.json()) as { flowCount: number }).flowCount).toBe(2);
  });

  it('answers an unexpected failure with a generic 500', async () => {
    categoryRepo.delete.mockRejectedValue(new Error('boom'));
    const res = await del();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to delete category' });
  });
});
