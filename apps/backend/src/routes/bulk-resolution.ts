import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { BulkResolveTransactionsSchema } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { atomicOperations } from '../services/AtomicOperations';

const bulkResolutionApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
    correlationId?: string;
  }
}>();

// Apply auth middleware
bulkResolutionApp.use('*', authMiddleware);

// POST /api/budgets/:budgetId/bulk-resolve-transactions
bulkResolutionApp.post(
  '/budgets/:budgetId/bulk-resolve-transactions',
  requireBudgetAccess('edit'),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const firebaseUid = user?.uid; // Firebase UID for SSE routing (connections keyed by Firebase UID)
    const budgetId = c.get('budgetId')!; // Set by requireBudgetAccess middleware
    const correlationId = c.get('correlationId');

    try {
      const body = await c.req.json();

      // BACKEND VALIDATION - validate matches array
      // Note: budgetId comes from route params, not request body
      const validationResult = BulkResolveTransactionsSchema.omit({ budgetId: true }).safeParse(body);

      if (!validationResult.success) {
        console.error('[Bulk Resolution] Validation failed:', validationResult.error);
        return c.json(
          {
            error: 'Invalid request data',
            details: validationResult.error.issues
          },
          400
        );
      }

      const { matches } = validationResult.data;

      console.log(`[Bulk Resolution] [${correlationId}] Processing ${matches.length} matches for budget ${budgetId}`);

      // Call atomic operation
      const result = await atomicOperations.bulkResolveTransactions(
        pgUserId,
        budgetId,
        matches,
        correlationId,
        firebaseUid, // Firebase UID for SSE routing (connections keyed by Firebase UID)
      );

      console.log(`[Bulk Resolution] [${correlationId}] Complete:`, {
        resolved: result.resolvedCount,
        transactionsAdded: result.transactionsAddedCount,
        failed: result.failedCount,
      });

      // SSE event is published by atomicOperations.bulkResolveTransactions
      // No need to publish here (was causing duplicate loadChanges calls)

      return c.json(result);
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Validation error', details: error.issues }, 400);
      }
      console.error('[Bulk Resolution] Error:', error);
      return c.json(
        { error: 'Failed to process bulk resolution' },
        500
      );
    }
  }
);

export default bulkResolutionApp;
