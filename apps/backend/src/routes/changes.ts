import { Hono } from 'hono';
import { createItemEventChangeRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import {
  UpsertChangeSchema,
  UpdateChangeSchema,
  AddTransactionSchema,
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { isVersionConflictError } from '../errors/version-conflict.error';

const changesApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();

// Apply auth middleware to all routes
changesApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/changes - Get all changes for a budget
changesApp.get(
  '/budgets/:budgetId/changes',
  requireBudgetAccess(),
  async (c) => {
    try {
      const budgetId = c.get('budgetId')!;
      const pgUserId = c.get('pgUserId')!;
      const usePublicPath = c.get('usePublicPath');
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      const { includeInHistory } = c.req.query();
      const changes = usePublicPath
        ? await itemEventChangeRepository.findByPublicBudget(
            pgUserId,
            budgetId,
            includeInHistory === 'true',
          )
        : await itemEventChangeRepository.findByBudgetId(
            pgUserId,
            budgetId,
            includeInHistory === 'true',
          );

      return c.json(changes);
    } catch (error) {
      console.error('Error fetching changes:', error);
      return c.json({ error: 'Failed to fetch changes' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/items/:itemId/changes - Get changes for a specific item
changesApp.get(
  '/budgets/:budgetId/items/:itemId/changes',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const itemId = c.req.param('itemId');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      const changes = await itemEventChangeRepository.findByItemId(
        pgUserId,
        itemId,
        budgetId,
      );
      return c.json(changes);
    } catch (error) {
      console.error('Error fetching item changes:', error);
      return c.json({ error: 'Failed to fetch item changes' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/items/:itemId/changes/:position - Get change for specific position
changesApp.get(
  '/budgets/:budgetId/items/:itemId/changes/:position',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const itemId = c.req.param('itemId');
    const position = parseInt(c.req.param('position'));

    if (isNaN(position)) {
      return c.json({ error: 'Position must be a number' }, 400);
    }

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      const change = await itemEventChangeRepository.findByPosition(
        pgUserId,
        itemId,
        position,
        budgetId,
      );
      if (!change) {
        return c.json({ error: 'Change not found' }, 404);
      }
      return c.json(change);
    } catch (error) {
      console.error('Error fetching change:', error);
      return c.json({ error: 'Failed to fetch change' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/changes - Create or update a change
changesApp.post(
  '/budgets/:budgetId/changes',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;

    let body;
    try {
      body = await c.req.json();
      const validated = UpsertChangeSchema.parse(body);

      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // If changing category, validate Transfer requirements
      if (validated.cat) {
        const { createCategoryRepository, createItemRepository } = await import(
          '../repositories'
        );
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Check if xfr is provided in the change, or if it exists on the item
          if (!validated.xfr) {
            // Need to check if the item already has xfr
            const itemRepository = createItemRepository(options);
            const item = await itemRepository.findById(
              pgUserId,
              validated.itemId,
              budgetId,
            );

            if (!item || !item.xfr) {
              return c.json(
                {
                  error:
                    'Transfer destination account is required for Transfer categories',
                },
                400,
              );
            }
          }
        }
      }

      // Extract transactions from validated data (txs property in schema)
      const { txs, ...changeData } = validated;

      // Determine if we should suppress the upsert event (we'll publish after transactions)
      const suppressEvent = txs !== undefined;

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      const change = await itemEventChangeRepository.upsert(
        pgUserId,
        {
          budgetId,
          ...changeData,
        } as Parameters<typeof itemEventChangeRepository.upsert>[1],
        suppressEvent,
      );

      // If transactions are provided (even empty array), store them and update hash registry
      if (txs !== undefined) {
        // Convert Date objects to ISO strings and ensure description is a string for the repository
        const txsWithStringDates = txs.map((tx) => ({
          ...tx,
          date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
          description: tx.description || '',
        }));
        await itemEventChangeRepository.updateTransactions(
          pgUserId,
          change.id,
          budgetId,
          change.itemId,
          txsWithStringDates,
        );

        // Add transactions to the response
        change.txs = txs;
      }

      return c.json(change, 201);
    } catch (error) {
      if (isVersionConflictError(error)) {
        throw error;
      }
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('Error creating change:', error);
      return c.json({ error: 'Failed to create change' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/changes/:id - Update a change
changesApp.put(
  '/budgets/:budgetId/changes/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const changeId = c.req.param('id');
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;

    try {
      const body = await c.req.json();
      const validated = UpdateChangeSchema.parse(body);

      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      const existingChange = await itemEventChangeRepository.findById(
        pgUserId,
        changeId,
        budgetId,
      );
      if (!existingChange) {
        return c.json({ error: 'Change not found' }, 404);
      }

      // Extract transactions from validated data (txs property in schema)
      const { txs, ...changeData } = validated;

      // Determine if we should suppress the upsert event (we'll publish after transactions)
      const suppressEvent = txs !== undefined;

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      const change = await itemEventChangeRepository.upsert(
        pgUserId,
        {
          id: changeId,
          budgetId,
          itemId: existingChange.itemId,
          schId: existingChange.schId,
          pos: existingChange.pos,
          ...changeData,
        } as Parameters<typeof itemEventChangeRepository.upsert>[1],
        suppressEvent,
      );

      // If transactions are provided, update them and hash registry
      if (txs !== undefined) {
        // Convert Date objects to ISO strings and ensure description is a string for the repository
        const txsWithStringDates = txs.map((tx) => ({
          ...tx,
          date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
          description: tx.description || '',
        }));
        await itemEventChangeRepository.updateTransactions(
          pgUserId,
          changeId,
          budgetId,
          existingChange.itemId,
          txsWithStringDates,
        );

        // Add transactions to the response
        change.txs = txs;
      }

      return c.json(change);
    } catch (error) {
      if (isVersionConflictError(error)) {
        throw error;
      }
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('Error updating change:', error);
      return c.json({ error: 'Failed to update change' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/changes/:id/transaction - Add a transaction to a change
changesApp.post(
  '/budgets/:budgetId/changes/:id/transaction',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const changeId = c.req.param('id');

    try {
      const body = await c.req.json();
      const validated = AddTransactionSchema.parse(body);

      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      await itemEventChangeRepository.addTransaction(
        pgUserId,
        changeId,
        budgetId,
        validated,
      );
      return c.json({ success: true });
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('Error adding transaction:', error);
      return c.json({ error: 'Failed to add transaction' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/changes/:id/mark-history - Mark change as in history
changesApp.post(
  '/budgets/:budgetId/changes/:id/mark-history',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const changeId = c.req.param('id');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await itemEventChangeRepository.markAsInHistory(
        pgUserId,
        changeId,
        budgetId,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error marking change as in history:', error);
      return c.json({ error: 'Failed to mark change as in history' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/changes/:id/restore - Restore change from history
changesApp.post(
  '/budgets/:budgetId/changes/:id/restore',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const changeId = c.req.param('id');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await itemEventChangeRepository.restoreFromHistory(
        pgUserId,
        changeId,
        budgetId,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error restoring change:', error);
      return c.json({ error: 'Failed to restore change' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/changes/:id - Delete a change
changesApp.delete(
  '/budgets/:budgetId/changes/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const changeId = c.req.param('id');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await itemEventChangeRepository.delete(pgUserId, budgetId, changeId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting change:', error);
      return c.json({ error: 'Failed to delete change' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/items/:itemId/changes/:position - Delete change by position
changesApp.delete(
  '/budgets/:budgetId/items/:itemId/changes/:position',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const itemId = c.req.param('itemId');
    const position = parseInt(c.req.param('position'));

    if (isNaN(position)) {
      return c.json({ error: 'Position must be a number' }, 400);
    }

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await itemEventChangeRepository.deleteByPosition(
        pgUserId,
        budgetId,
        itemId,
        position,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting change by position:', error);
      return c.json({ error: 'Failed to delete change' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items/events/changes/bulk - Bulk upsert changes
changesApp.post(
  '/budgets/:budgetId/items/events/changes/bulk',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;

    try {
      const body = await c.req.json();
      const { changes } = body;

      if (!Array.isArray(changes)) {
        return c.json({ error: 'Changes must be an array' }, 400);
      }

      // Validate each change using UpsertChangeSchema
      const validatedChanges = changes.map((change) =>
        UpsertChangeSchema.parse(change),
      );

      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // Perform bulk upsert - pgUserId for RLS, firebaseUid via repository options for SSE
      const result = await itemEventChangeRepository.bulkUpsert(
        pgUserId,
        validatedChanges.map((change) => ({
          budgetId,
          ...change,
          upd: new Date().toISOString(),
        })),
      );

      return c.json(result, 201);
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('Error performing bulk upsert:', error);
      return c.json({ error: 'Failed to perform bulk upsert' }, 500);
    }
  },
);

export default changesApp;
