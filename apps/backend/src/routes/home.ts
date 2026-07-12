import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { HomeDashboardQuerySchema } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  createReceiptRepository,
  createRecipeRepository,
  createShoppingListRepository,
  createThemeRepository,
  createIconSetRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

/**
 * Home dashboard aggregate endpoints.
 *
 * Receipts, shopping lists, and recipes are budget-scoped, but the home grids
 * show the most-recent items across EVERY budget the user can access. Doing that
 * on the client meant one request per budget per feature: a burst of ~30 calls
 * on load that overwhelmed the backend. The dashboard route moves five
 * dashboard-specific data sets behind one authenticated request. The per-card routes
 * remain temporarily for stale PWA bundles.
 *
 * Read-only. There is no single budget to gate on, so instead of
 * requireBudgetAccess the cross-budget RLS lives in each repository's WHERE
 * (budget_access.shared_with_user_id = pgUserId AND accepted, unexpired).
 */
const homeApp = new Hono<{ Variables: UserContext }>();

homeApp.use('*', authMiddleware);

// The repositories clamp to [1, 50]; this only guards against a NaN query param.
const parseLimit = (raw: string | undefined): number => {
  const n = Number(raw ?? 10);
  return Number.isFinite(n) ? n : 10;
};

homeApp.get(
  '/dashboard',
  zValidator('query', HomeDashboardQuerySchema),
  async (c) => {
    const pgUserId = c.get('pgUserId');
    const options = getRepositoryOptions(c);
    const { limit } = c.req.valid('query');

    const [
      recentReceipts,
      recentShoppingLists,
      recentRecipes,
      themes,
      iconSets,
    ] = await Promise.all([
      createReceiptRepository(options).listRecentAcrossBudgets(pgUserId, limit),
      createShoppingListRepository(options).listRecentAcrossBudgets(
        pgUserId,
        limit,
      ),
      createRecipeRepository(options).listRecentAcrossBudgets(pgUserId, limit),
      createThemeRepository(options).findByUserId(pgUserId),
      createIconSetRepository(options).findByUserId(pgUserId),
    ]);

    return c.json({
      recentReceipts,
      recentShoppingLists,
      recentRecipes,
      themes,
      iconSets,
    });
  },
);

homeApp.get('/recent-receipts', async (c) => {
  const pgUserId = c.get('pgUserId');
  const repo = createReceiptRepository(getRepositoryOptions(c));
  const items = await repo.listRecentAcrossBudgets(
    pgUserId,
    parseLimit(c.req.query('limit')),
  );
  return c.json({ items });
});

homeApp.get('/recent-shopping-lists', async (c) => {
  const pgUserId = c.get('pgUserId');
  const repo = createShoppingListRepository(getRepositoryOptions(c));
  const items = await repo.listRecentAcrossBudgets(
    pgUserId,
    parseLimit(c.req.query('limit')),
  );
  return c.json({ items });
});

homeApp.get('/recent-recipes', async (c) => {
  const pgUserId = c.get('pgUserId');
  const repo = createRecipeRepository(getRepositoryOptions(c));
  const items = await repo.listRecentAcrossBudgets(
    pgUserId,
    parseLimit(c.req.query('limit')),
  );
  return c.json({ items });
});

export default homeApp;
