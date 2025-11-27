import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { BulkResolveTransactionsSchema } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { atomicOperations } from '../services/AtomicOperations';
import { redisService } from '../services/redis';
import { createCompositeChangeEvent } from '../types/events';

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
        correlationId
      );

      console.log(`[Bulk Resolution] [${correlationId}] Complete:`, {
        resolved: result.resolvedCount,
        transactionsAdded: result.transactionsAddedCount,
        failed: result.failedCount,
      });

      // Emit SSE event to notify frontend of resolved items
      // This allows the grid to remove resolved events automatically
      if (result.resolvedCount > 0 || result.transactionsAddedCount > 0) {
        const user = c.get('user');
        const firebaseUid = user?.uid;

        if (firebaseUid) {
          // Build list of affected entities
          const resolvedItemIds = new Set<string>();
          const failedItemIds = new Set(result.failures?.map(f => f.itemId) || []);

          // Get successfully resolved items (those not in failures)
          for (const match of matches) {
            if (!failedItemIds.has(match.itemId)) {
              resolvedItemIds.add(match.itemId);
            }
          }

          const event = createCompositeChangeEvent(
            'updated',
            {
              items: Array.from(resolvedItemIds),
              itemEvents: matches
                .filter(m => !failedItemIds.has(m.itemId))
                .map(m => `${m.itemId}-${m.eventPos}`),
            },
            {
              action: 'ai-transaction-match',
              primaryEntityId: budgetId,
              description: `Resolved ${result.resolvedCount} items, added ${result.transactionsAddedCount} transactions`,
            },
            firebaseUid,
            budgetId,
            undefined,
            correlationId,
          );

          // Publish to Redis (non-blocking)
          redisService.publish('data-changes', event).catch(err => {
            console.error('[Bulk Resolution] Failed to publish SSE event:', err);
          });

          console.log(`[Bulk Resolution] [${correlationId}] SSE event published for ${resolvedItemIds.size} items`);
        }
      }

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
