import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createReceiptRepository,
  createRecipeRepository,
  createShoppingListRepository,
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
 * Home dashboard aggregate endpoints - one request per "Recent" card.
 *
 * Receipts, shopping lists, and recipes are budget-scoped, but the home grids
 * show the most-recent items across EVERY budget the user can access. Doing that
 * on the client meant one request per budget per feature: a burst of ~30 calls
 * on load that overwhelmed the backend. These endpoints move the aggregation
 * server-side so each card fetches a single request.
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
