import { Hono } from 'hono';
import { createItemEventChangeRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import {
  UpsertChangeSchema,
  UpdateChangeSchema,
  AddTransactionSchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

const changesApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
changesApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/changes - Get all changes for a budget
changesApp.get('/budgets/:budgetId/changes', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const { includeInHistory } = c.req.query();
    const options = getRepositoryOptions(c);
    const itemEventChangeRepository = createItemEventChangeRepository(options);
    const changes = await itemEventChangeRepository.findByBudgetId(
      budgetId,
      includeInHistory === 'true'
    );

    return c.json(changes);
  } catch (error) {
    console.error('Error fetching changes:', error);
    return c.json({ error: 'Failed to fetch changes' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/:itemId/changes - Get changes for a specific item
changesApp.get('/budgets/:budgetId/items/:itemId/changes', async (c) => {
  const itemId = c.req.param('itemId');

  try {
    const options = getRepositoryOptions(c);
    const itemEventChangeRepository = createItemEventChangeRepository(options);
    const changes = await itemEventChangeRepository.findByItemId(itemId);
    return c.json(changes);
  } catch (error) {
    console.error('Error fetching item changes:', error);
    return c.json({ error: 'Failed to fetch item changes' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/:itemId/changes/:position - Get change for specific position
changesApp.get('/budgets/:budgetId/items/:itemId/changes/:position', async (c) => {
  const itemId = c.req.param('itemId');
  const position = parseInt(c.req.param('position'));

  if (isNaN(position)) {
    return c.json({ error: 'Position must be a number' }, 400);
  }

  try {
    const options = getRepositoryOptions(c);
    const itemEventChangeRepository = createItemEventChangeRepository(options);
    const change = await itemEventChangeRepository.findByPosition(itemId, position);
    if (!change) {
      return c.json({ error: 'Change not found' }, 404);
    }
    return c.json(change);
  } catch (error) {
    console.error('Error fetching change:', error);
    return c.json({ error: 'Failed to fetch change' }, 500);
  }
});

// POST /api/budgets/:budgetId/changes - Create or update a change
changesApp.post('/budgets/:budgetId/changes', async (c) => {
  const budgetId = c.req.param('budgetId');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body;
  try {
    body = await c.req.json();
    const validated = UpsertChangeSchema.parse(body);

    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Extract transactions from validated data (txs property in schema)
    const { txs, ...changeData } = validated;

    // Determine if we should suppress the upsert event (we'll publish after transactions)
    const suppressEvent = txs && txs.length > 0;

    // Create/update the change (pass Firebase UID for SSE event routing)
    const change = await itemEventChangeRepository.upsert(
      user.uid,
      {
        budgetId,
        ...changeData,
      } as Parameters<typeof itemEventChangeRepository.upsert>[1],
      suppressEvent
    );

    // If transactions are provided, store them and update hash registry
    if (txs && txs.length > 0) {
      // Convert Date objects to ISO strings and ensure description is a string for the repository
      const txsWithStringDates = txs.map(tx => ({
        ...tx,
        date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
        description: tx.description || '',
      }));
      await itemEventChangeRepository.updateTransactions(user.uid, change.id, change.itemId, txsWithStringDates);

      // Add transactions to the response
      change.txs = txs;
    }

    return c.json(change, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating change:', error);
    return c.json({ error: 'Failed to create change' }, 500);
  }
});

// PUT /api/budgets/:budgetId/changes/:id - Update a change
changesApp.put('/budgets/:budgetId/changes/:id', async (c) => {
  const changeId = c.req.param('id');
  const budgetId = c.req.param('budgetId');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = UpdateChangeSchema.parse(body);

    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    const existingChange = await itemEventChangeRepository.findById(changeId);
    if (!existingChange) {
      return c.json({ error: 'Change not found' }, 404);
    }

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Extract transactions from validated data (txs property in schema)
    const { txs, ...changeData } = validated;

    // Determine if we should suppress the upsert event (we'll publish after transactions)
    const suppressEvent = txs && txs.length > 0;

    // Pass Firebase UID for SSE event routing
    const change = await itemEventChangeRepository.upsert(
      user.uid,
      {
        id: changeId,
        budgetId,
        itemId: existingChange.itemId,
        pos: existingChange.pos,
        ...changeData,
      } as Parameters<typeof itemEventChangeRepository.upsert>[1],
      suppressEvent
    );

    // If transactions are provided, update them and hash registry
    if (txs && txs.length > 0) {
      // Convert Date objects to ISO strings and ensure description is a string for the repository
      const txsWithStringDates = txs.map(tx => ({
        ...tx,
        date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
        description: tx.description || '',
      }));
      await itemEventChangeRepository.updateTransactions(user.uid, changeId, existingChange.itemId, txsWithStringDates);

      // Add transactions to the response
      change.txs = txs;
    }

    return c.json(change);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating change:', error);
    return c.json({ error: 'Failed to update change' }, 500);
  }
});

// POST /api/budgets/:budgetId/changes/:id/transaction - Add a transaction to a change
changesApp.post('/budgets/:budgetId/changes/:id/transaction', async (c) => {
  const changeId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validated = AddTransactionSchema.parse(body);

    const options = getRepositoryOptions(c);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    await itemEventChangeRepository.addTransaction(changeId, validated);
    return c.json({ success: true });
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error adding transaction:', error);
    return c.json({ error: 'Failed to add transaction' }, 500);
  }
});

// POST /api/budgets/:budgetId/changes/:id/mark-history - Mark change as in history
changesApp.post('/budgets/:budgetId/changes/:id/mark-history', async (c) => {
  const changeId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Pass Firebase UID for SSE event routing
    await itemEventChangeRepository.markAsInHistory(user.uid, changeId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error marking change as in history:', error);
    return c.json({ error: 'Failed to mark change as in history' }, 500);
  }
});

// POST /api/budgets/:budgetId/changes/:id/restore - Restore change from history
changesApp.post('/budgets/:budgetId/changes/:id/restore', async (c) => {
  const changeId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Pass Firebase UID for SSE event routing
    await itemEventChangeRepository.restoreFromHistory(user.uid, changeId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error restoring change:', error);
    return c.json({ error: 'Failed to restore change' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/changes/:id - Delete a change
changesApp.delete('/budgets/:budgetId/changes/:id', async (c) => {
  const changeId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Pass Firebase UID for SSE event routing
    await itemEventChangeRepository.delete(user.uid, changeId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting change:', error);
    return c.json({ error: 'Failed to delete change' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/items/:itemId/changes/:position - Delete change by position
changesApp.delete('/budgets/:budgetId/items/:itemId/changes/:position', async (c) => {
  const itemId = c.req.param('itemId');
  const position = parseInt(c.req.param('position'));
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  if (isNaN(position)) {
    return c.json({ error: 'Position must be a number' }, 400);
  }

  try {
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const itemEventChangeRepository = createItemEventChangeRepository(options);

    // Get or create PostgreSQL user (for potential future DB operations)
    await userRepository.findOrCreate(user.uid, user.email || '');

    // Pass Firebase UID for SSE event routing
    await itemEventChangeRepository.deleteByPosition(user.uid, itemId, position);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting change by position:', error);
    return c.json({ error: 'Failed to delete change' }, 500);
  }
});

export default changesApp;