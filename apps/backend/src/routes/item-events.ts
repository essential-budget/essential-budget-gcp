import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { createItemEventChangeRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

const itemEventsApp = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string };
}>();

// Apply auth middleware to all routes
itemEventsApp.use('*', authMiddleware);

// Schema for bulk update
const BulkUpdateSchema = z.object({
  updates: z.array(
    z.object({
      id: z.string(),
      sort: z.number().optional(),
      actualAmount: z.number().optional(),
      actualDate: z.string().optional(),
    }),
  ),
  context: z.string().optional(),
});

// Schema for reorder
const ReorderSchema = z.object({
  eventId: z.string(),
  toIndex: z.number(),
  currentEvents: z.array(z.any()), // This would need proper typing
  headerType: z.string().optional(),
});

// PUT /api/budgets/:budgetId/item-events/bulk-update - Bulk update for drag-drop
itemEventsApp.put(
  '/budgets/:budgetId/item-events/bulk-update',
  requireBudgetAccess('edit'),
  jsonValidator(BulkUpdateSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // Process updates sequentially — executeInTransaction mutates repository
      // instance state (sqlClient), so concurrent calls on the same instance deadlock
      const results = [];
      for (const update of validated.updates) {
        const updateData: Record<string, unknown> = {};

        if (update.sort !== undefined) {
          updateData.sort = update.sort;
        }
        if (update.actualAmount !== undefined) {
          updateData.actAmt = update.actualAmount;
        }
        if (update.actualDate !== undefined) {
          updateData.actDt = update.actualDate;
        }

        // Find the change by ID and update it (RLS via pgUserId)
        const existingChange = await itemEventChangeRepository.findById(
          pgUserId,
          update.id,
          budgetId,
        );
        if (!existingChange) {
          results.push({ id: update.id, error: 'Not found' });
          continue;
        }

        const updatedChange = await itemEventChangeRepository.upsert(pgUserId, {
          id: update.id,
          budgetId,
          itemId: existingChange.itemId,
          schId: existingChange.schId, // Required for schedule-independent positions
          pos: existingChange.pos,
          ...updateData,
        } as Parameters<typeof itemEventChangeRepository.upsert>[1]);

        results.push({ id: update.id, success: true, data: updatedChange });
      }

      // Emit bulk change event for SSE
      itemEventChangeRepository.emit('bulk:updated', {
        budgetId,
        updates: results.filter((r) => r.success),
        context: validated.context,
      });

      return c.json({
        success: true,
        results,
        context: validated.context,
      });
    } catch (error) {
      console.error('Error in bulk update:', error);
      return c.json({ error: 'Failed to perform bulk update' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/item-events/reorder - Reorder item events
itemEventsApp.post(
  '/budgets/:budgetId/item-events/reorder',
  requireBudgetAccess('edit'),
  jsonValidator(ReorderSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemEventChangeRepository =
        createItemEventChangeRepository(options);

      // Reorder logic: update the sort order of affected events
      // This is a placeholder - the actual implementation would need to:
      // 1. Parse the eventId to get itemId and position
      // 2. Update sort orders for affected events
      // 3. Handle the reordering based on headerType

      // For now, we'll just return success
      // TODO: Implement actual reordering logic based on frontend requirements

      // Emit reorder event for SSE
      itemEventChangeRepository.emit('events:reordered', {
        budgetId,
        eventId: validated.eventId,
        toIndex: validated.toIndex,
      });

      return c.json({ success: true });
    } catch (error) {
      console.error('Error reordering events:', error);
      return c.json({ error: 'Failed to reorder events' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/item-events/:id/resolve - Resolve an event atomically
itemEventsApp.post(
  '/budgets/:budgetId/item-events/:id/resolve',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const eventId = c.req.param('id'); // Format: itemId-position
    const correlationId = c.req.header('X-Correlation-ID');

    try {
      // Parse the event ID (format: itemId-position)
      // Handle UUIDs which contain hyphens - split from the last hyphen
      const lastHyphenIndex = eventId.lastIndexOf('-');
      if (lastHyphenIndex === -1) {
        return c.json(
          { error: 'Invalid event ID format. Expected: itemId-position' },
          400,
        );
      }

      const itemId = eventId.substring(0, lastHyphenIndex);
      const positionStr = eventId.substring(lastHyphenIndex + 1);
      const position = parseInt(positionStr);

      if (!itemId || isNaN(position)) {
        return c.json(
          { error: 'Invalid event ID format. Expected: itemId-position' },
          400,
        );
      }

      // Use atomic operation service
      const { atomicOperations } = await import('../services/AtomicOperations');
      const firebaseUid = c.get('user')?.uid; // Firebase UID for SSE routing (connections keyed by Firebase UID)
      const result = await atomicOperations.resolveItemEvent(
        pgUserId,
        budgetId,
        itemId,
        position,
        correlationId,
        firebaseUid,
      );

      if (!result.success) {
        return c.json(
          { error: result.error || 'Failed to resolve event' },
          400,
        );
      }

      return c.json({
        success: true,
        message: 'Event resolved successfully',
        data: {
          itemId,
          position,
          historyItem: result.historyItem,
        },
      });
    } catch (error) {
      console.error('Error resolving event:', error);
      return c.json(
        {
          error: 'Failed to resolve event',
          details: error instanceof Error ? error.message : 'Unknown error',
        },
        500,
      );
    }
  },
);

export default itemEventsApp;
