import { Hono } from 'hono';
import { createHistoryRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import {
  HistoryQuerySchema,
  CreateHistoryEntrySchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

const historyApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
historyApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/history - Get history items with filtering
historyApp.get('/budgets/:budgetId/history', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    // Parse query parameters
    const query = c.req.query();

    // Handle multiple status params (Hono's query() only returns last value)
    // We need to manually get all status values if there are multiple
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

    const history = await historyRepository.loadHistory(budgetId, {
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
historyApp.get('/budgets/:budgetId/history/item/:itemId', async (c) => {
  const itemId = c.req.param('itemId');

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);
    const history = await historyRepository.findByItemId(itemId);
    return c.json(history);
  } catch (error) {
    console.error('Error fetching item history:', error);
    return c.json({ error: 'Failed to fetch item history' }, 500);
  }
});

// GET /api/budgets/:budgetId/history/chart - Get resolved history for date range (for charts)
historyApp.get('/budgets/:budgetId/history/chart', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const { startDate, endDate } = c.req.query();

    if (!startDate || !endDate) {
      return c.json({ error: 'startDate and endDate are required' }, 400);
    }

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    const history = await historyRepository.getResolvedForDateRange(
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

// POST /api/budgets/:budgetId/history - Create a history entry (resolve/delete item)
historyApp.post('/budgets/:budgetId/history', async (c) => {
  const budgetId = c.req.param('budgetId');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body: unknown;
  try {
    body = await c.req.json();
    const validated = CreateHistoryEntrySchema.parse(body);

    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const historyRepository = createHistoryRepository(options);

    // Get or create PostgreSQL user
    const pgUser = await userRepository.findOrCreate(user.uid, user.email || '');

    const historyId = await historyRepository.createHistoryEntry(
      pgUser.id,
      budgetId,
      validated.itemEvent,
      validated.status as ItemEventStatus.Resolved | ItemEventStatus.Deleted
    );

    return c.json({ id: historyId }, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating history entry:', error);
    console.error('Error stack:', error instanceof Error ? error.stack : 'No stack');
    console.error('Request body:', body ? JSON.stringify(body, null, 2) : 'No body');
    return c.json({
      error: 'Failed to create history entry',
      details: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

// POST /api/budgets/:budgetId/history/:id/undo - Undo a history item
historyApp.post('/budgets/:budgetId/history/:id/undo', async (c) => {
  const historyId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const historyRepository = createHistoryRepository(options);

    // Get or create PostgreSQL user
    const pgUser = await userRepository.findOrCreate(user.uid, user.email || '');

    const result = await historyRepository.undoHistoryItem(pgUser.id, historyId);
    return c.json(result);
  } catch (error) {
    console.error('Error undoing history item:', error);
    return c.json({ error: 'Failed to undo history item' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/history/:id - Delete a history entry
historyApp.delete('/budgets/:budgetId/history/:id', async (c) => {
  const historyId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);
    await historyRepository.deleteHistoryEntry(historyId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting history entry:', error);
    return c.json({ error: 'Failed to delete history entry' }, 500);
  }
});

export default historyApp;