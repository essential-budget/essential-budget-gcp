import { Hono } from 'hono';
import { createFlowEventChangeRepository } from '../repositories/flow-event-change.repository';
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      const { includeInHistory } = c.req.query();
      const changes = usePublicPath
        ? await flowEventChangeRepository.findByPublicBudget(
            pgUserId,
            budgetId,
            includeInHistory === 'true',
          )
        : await flowEventChangeRepository.findByBudgetId(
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

// GET /api/budgets/:budgetId/flows/:flowId/changes - Get changes for a specific flow
changesApp.get(
  '/budgets/:budgetId/flows/:flowId/changes',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const flowId = c.req.param('flowId');

    try {
      const options = getRepositoryOptions(c);
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      const changes = await flowEventChangeRepository.findByFlowId(
        pgUserId,
        flowId,
        budgetId,
      );
      return c.json(changes);
    } catch (error) {
      console.error('Error fetching flow changes:', error);
      return c.json({ error: 'Failed to fetch flow changes' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/flows/:flowId/changes/:position - Get change for specific position
changesApp.get(
  '/budgets/:budgetId/flows/:flowId/changes/:position',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const flowId = c.req.param('flowId');
    const position = parseInt(c.req.param('position'));

    if (isNaN(position)) {
      return c.json({ error: 'Position must be a number' }, 400);
    }

    try {
      const options = getRepositoryOptions(c);
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      const change = await flowEventChangeRepository.findByPosition(
        pgUserId,
        flowId,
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // If changing category, validate Transfer requirements
      if (validated.cat) {
        const { createCategoryRepository, createFlowRepository } = await import(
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
            const flowRepository = createFlowRepository(options);
            const item = await flowRepository.findById(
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

      const changePayload = {
        budgetId,
        ...changeData,
      } as Parameters<typeof flowEventChangeRepository.upsert>[1];

      let change;
      if (txs !== undefined) {
        // Change + transactions commit in ONE transaction (B-M4); the
        // complete SSE event publishes after that single commit.
        const txsWithStringDates = txs.map((tx) => ({
          ...tx,
          date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
          description: tx.description || '',
        }));
        change = await flowEventChangeRepository.upsertWithTransactions(
          pgUserId,
          changePayload,
          txsWithStringDates,
        );
        // Add transactions to the response
        change.txs = txs;
      } else {
        // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
        change = await flowEventChangeRepository.upsert(
          pgUserId,
          changePayload,
        );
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      const existingChange = await flowEventChangeRepository.findById(
        pgUserId,
        changeId,
        budgetId,
      );
      if (!existingChange) {
        return c.json({ error: 'Change not found' }, 404);
      }

      // Extract transactions from validated data (txs property in schema)
      const { txs, ...changeData } = validated;

      const changePayload = {
        id: changeId,
        budgetId,
        itemId: existingChange.itemId,
        schId: existingChange.schId,
        pos: existingChange.pos,
        ...changeData,
      } as Parameters<typeof flowEventChangeRepository.upsert>[1];

      let change;
      if (txs !== undefined) {
        // Change + transactions commit in ONE transaction (B-M4); the
        // complete SSE event publishes after that single commit.
        const txsWithStringDates = txs.map((tx) => ({
          ...tx,
          date: tx.date instanceof Date ? tx.date.toISOString() : tx.date,
          description: tx.description || '',
        }));
        change = await flowEventChangeRepository.upsertWithTransactions(
          pgUserId,
          changePayload,
          txsWithStringDates,
        );
        // Add transactions to the response
        change.txs = txs;
      } else {
        // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
        change = await flowEventChangeRepository.upsert(
          pgUserId,
          changePayload,
        );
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      await flowEventChangeRepository.addTransaction(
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await flowEventChangeRepository.markAsInHistory(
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await flowEventChangeRepository.restoreFromHistory(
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await flowEventChangeRepository.delete(pgUserId, budgetId, changeId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting change:', error);
      return c.json({ error: 'Failed to delete change' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/flows/:flowId/changes/:position - Delete change by position
changesApp.delete(
  '/budgets/:budgetId/flows/:flowId/changes/:position',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const flowId = c.req.param('flowId');
    const position = parseInt(c.req.param('position'));

    if (isNaN(position)) {
      return c.json({ error: 'Position must be a number' }, 400);
    }

    try {
      const options = getRepositoryOptions(c);
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // pgUserId for RLS, firebaseUid passed via repository options for SSE routing
      await flowEventChangeRepository.deleteByPosition(
        pgUserId,
        budgetId,
        flowId,
        position,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting change by position:', error);
      return c.json({ error: 'Failed to delete change' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/flows/events/changes/bulk - Bulk upsert changes
changesApp.post(
  '/budgets/:budgetId/flows/events/changes/bulk',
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
      const flowEventChangeRepository =
        createFlowEventChangeRepository(options);

      // Batch-size telemetry: the frontend diff minimizer should usually
      // produce small batches (often 1 row); sustained large batches mean it
      // needs review (2026-06-11 decision; review only, do not rewrite it).
      console.info('[changes/bulk] batch size:', validatedChanges.length);

      // Perform bulk upsert - pgUserId for RLS, firebaseUid via repository options for SSE
      const result = await flowEventChangeRepository.bulkUpsert(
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
