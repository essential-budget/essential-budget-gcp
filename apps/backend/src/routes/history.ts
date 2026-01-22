import { Hono } from 'hono';
import { createHistoryRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import {
  HistoryQuerySchema,
  CreateHistoryEntrySchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createSubscriptionService } from '../lib/services/subscription.service';

const historyApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string } }>();

// Apply auth middleware to all routes
historyApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/history - Get history items with filtering
historyApp.get('/budgets/:budgetId/history', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  try {
    // Parse query parameters
    const query = c.req.query();

    // Handle multiple status params (Hono's query() only returns last value)
    const url = new URL(c.req.url);
    const statusParams = url.searchParams.getAll('status');

    // Build query object with proper array handling
    const queryObject = {
      ...query,
      status: statusParams.length > 1 ? statusParams : (statusParams.length === 1 ? statusParams[0] : undefined),
    };

    const validated = HistoryQuerySchema.parse(queryObject);

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const history = await historyRepository.loadHistory(pgUserId, budgetId, {
      status: validated.status as ItemEventStatus | ItemEventStatus[] | undefined,
      searchText: validated.searchText,
      startDate: validated.startDate,
      endDate: validated.endDate,
      limit: validated.limit,
      offset: validated.offset,
      lastDoc: validated.lastDoc,
    });

    return c.json(history);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid query parameters', details: error.issues }, 400);
    }
    console.error('Error fetching history:', error);
    console.error('Error details:', error instanceof Error ? error.message : String(error));
    console.error('Stack:', error instanceof Error ? error.stack : 'No stack trace');
    return c.json({
      error: 'Failed to fetch history',
      details: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

// GET /api/budgets/:budgetId/history/item/:itemId - Get history for a specific item
historyApp.get('/budgets/:budgetId/history/item/:itemId', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;
  const itemId = c.req.param('itemId');

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);
    const history = await historyRepository.findByItemId(pgUserId, itemId, budgetId);
    return c.json(history);
  } catch (error) {
    console.error('Error fetching item history:', error);
    return c.json({ error: 'Failed to fetch item history' }, 500);
  }
});

// GET /api/budgets/:budgetId/history/chart - Get resolved history for date range (for charts)
historyApp.get('/budgets/:budgetId/history/chart', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;

  try {
    const { startDate, endDate } = c.req.query();

    if (!startDate || !endDate) {
      return c.json({ error: 'startDate and endDate are required' }, 400);
    }

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const history = await historyRepository.getResolvedForDateRange(
      pgUserId,
      budgetId,
      new Date(startDate),
      new Date(endDate)
    );

    return c.json(history);
  } catch (error) {
    console.error('Error fetching chart history:', error);
    return c.json({ error: 'Failed to fetch chart history' }, 500);
  }
});

// GET /api/budgets/:budgetId/history/year/:year - Get resolved history for a calendar year (for chart caching)
historyApp.get('/budgets/:budgetId/history/year/:year', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;
  const yearParam = c.req.param('year');

  try {
    const year = parseInt(yearParam, 10);

    if (isNaN(year) || year < 1900 || year > 2100) {
      return c.json({ error: 'Invalid year parameter' }, 400);
    }

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const history = await historyRepository.getResolvedForYear(
      pgUserId,
      budgetId,
      year
    );

    return c.json(history);
  } catch (error) {
    console.error('Error fetching year history:', error);
    return c.json({ error: 'Failed to fetch year history' }, 500);
  }
});

// GET /api/budgets/:budgetId/history/date-range - Get earliest and latest history dates
historyApp.get('/budgets/:budgetId/history/date-range', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const dateRange = await historyRepository.getHistoryDateRange(pgUserId, budgetId);

    return c.json({
      earliestDate: dateRange.earliestDate?.toISOString() || null,
      latestDate: dateRange.latestDate?.toISOString() || null,
    });
  } catch (error) {
    console.error('Error fetching history date range:', error);
    return c.json({ error: 'Failed to fetch history date range' }, 500);
  }
});

// GET /api/budgets/:budgetId/history/status - Get history status (count, limit, warning)
historyApp.get('/budgets/:budgetId/history/status', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);
    const userRepository = createUserRepository(options);
    const subscriptionService = createSubscriptionService(options);

    // Get history count for this budget (RLS via pgUserId)
    const count = await historyRepository.getHistoryCount(pgUserId, budgetId);

    // Get user's subscription status
    const subscription = await subscriptionService.getUserSubscription(pgUserId);
    const isPremium = subscription.tier === 'premium';

    // Determine limit based on premium status
    const limit = isPremium ? null : 1000; // null means no limit (5 years for premium)

    // Show warning if count is >= 95% of limit (non-premium only)
    const showWarning = !isPremium && limit !== null && count >= limit * 0.95;

    // Check if user has dismissed the warning
    const settings = await userRepository.loadSettings(pgUserId);
    const warningDismissed = settings?.dismissHistoryLimitWarning ?? false;

    return c.json({
      count,
      limit,
      isPremium,
      showWarning,
      warningDismissed,
    });
  } catch (error) {
    console.error('Error fetching history status:', error);
    return c.json({ error: 'Failed to fetch history status' }, 500);
  }
});

// POST /api/budgets/:budgetId/history - Create a history entry (resolve/delete item)
historyApp.post(
  '/budgets/:budgetId/history',
  requireBudgetAccess('edit'),
  jsonValidator(CreateHistoryEntrySchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const historyRepository = createHistoryRepository(options);

      const historyId = await historyRepository.createHistoryEntry(
        pgUserId,
        budgetId,
        validated.itemEvent,
        validated.status as ItemEventStatus.Resolved | ItemEventStatus.Deleted
      );

      return c.json({ id: historyId }, 201);
    } catch (error) {
      console.error('Error creating history entry:', error);
      console.error('Error stack:', error instanceof Error ? error.stack : 'No stack');
      return c.json({
        error: 'Failed to create history entry',
        details: error instanceof Error ? error.message : String(error)
      }, 500);
    }
  }
);

// GET /api/budgets/:budgetId/history/:id - Get a single history item by ID
historyApp.get('/budgets/:budgetId/history/:id', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!;
  const pgUserId = c.get('pgUserId')!;
  const historyId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const historyItem = await historyRepository.findById(pgUserId, budgetId, historyId);

    if (!historyItem) {
      return c.json({ error: 'History item not found' }, 404);
    }

    return c.json(historyItem);
  } catch (error) {
    console.error('Error fetching history item:', error);
    return c.json({ error: 'Failed to fetch history item' }, 500);
  }
});

// POST /api/budgets/:budgetId/history/:id/undo - Undo a history item
historyApp.post('/budgets/:budgetId/history/:id/undo', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');
  const historyId = c.req.param('id');
  const pgUserId = c.get('pgUserId');
  const body = await c.req.json();
  const reverseBalance = body.reverseBalance !== undefined ? body.reverseBalance : true;

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const result = await historyRepository.undoHistoryItem(pgUserId, budgetId, historyId, reverseBalance);
    return c.json(result);
  } catch (error) {
    console.error('Error undoing history item:', error);
    return c.json({ error: 'Failed to undo history item' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/history/:id - Delete a history entry
historyApp.delete('/budgets/:budgetId/history/:id', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const historyId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);
    await historyRepository.deleteHistoryEntry(pgUserId, historyId, budgetId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting history entry:', error);
    return c.json({ error: 'Failed to delete history entry' }, 500);
  }
});

export default historyApp;
