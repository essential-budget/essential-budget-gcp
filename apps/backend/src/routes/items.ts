import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import {
  createItemRepository,
  createHistoryRepository,
  createCategoryRepository,
} from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  CreateItemSchema,
  UpdateItemSchema,
  MarkPositionSchema,
  ItemEventStatus,
} from '@my-eb-app/shared';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { checkResourceLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { stripBankFields } from '../utils/data-transformers';

// Inline schemas for bulk operations
const ReorderItemsSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      sort: z.number(),
    }),
  ),
});

const UpdateAccountRefsSchema = z.object({
  oldAccountId: z.uuid(),
  newAccountId: z.uuid(),
});

const UpdateCategoryRefsSchema = z.object({
  oldCategoryId: z.uuid(),
  newCategoryId: z.uuid().optional(),
});

// Helper to convert null to undefined (database returns null, but our types expect undefined)
const nullToUndefined = <T>(schema: z.ZodType<T>) =>
  z.preprocess((val) => (val === null ? undefined : val), schema.optional());

// Schema for resolve-event endpoint
// Validates the itemEvent structure required by createHistoryEntry
// Note: Use nullToUndefined() for optional fields that may be null from the database
const ResolveEventSchema = z.object({
  itemEvent: z.object({
    schId: z.uuid(),
    pos: z.number().int().min(1, 'pos must be a positive integer'),
    dueOn: z
      .string()
      .or(z.date())
      .transform((val) => (typeof val === 'string' ? new Date(val) : val)),
    // payOn: effective/displayed date (user-adjusted via change record, or same as dueOn if not moved)
    // Charts use this to show resolved items on the same date where they appeared on the planner
    payOn: nullToUndefined(
      z
        .string()
        .or(z.date())
        .transform((val) => (typeof val === 'string' ? new Date(val) : val)),
    ),
    amt: nullToUndefined(z.number()),
    actualAmount: nullToUndefined(z.number()),
    schedule: nullToUndefined(
      z.object({
        amt: nullToUndefined(z.number()),
      }),
    ),
    item: z.object({
      id: z.uuid(),
      nm: nullToUndefined(z.string()),
      des: nullToUndefined(z.string()),
      act: nullToUndefined(z.uuid()),
      cat: nullToUndefined(z.uuid()),
      xfr: nullToUndefined(z.uuid()),
      trk: z.boolean().nullish(),
    }),
    change: nullToUndefined(
      z.object({
        id: nullToUndefined(z.uuid()),
        nm: nullToUndefined(z.string()),
        des: nullToUndefined(z.string()),
        amt: nullToUndefined(z.number()),
        act: nullToUndefined(z.uuid()),
        cat: nullToUndefined(z.uuid()),
        xfr: nullToUndefined(z.uuid()),
        pdOn: nullToUndefined(
          z
            .string()
            .or(z.date())
            .transform((val) =>
              typeof val === 'string' ? new Date(val) : val,
            ),
        ),
      }),
    ),
  }),
  status: z.enum(['R', 'D']).optional(), // Defaults to 'R' (Resolved)
});

// Schema for delete-event endpoint - reuses same itemEvent structure as resolve
const DeleteEventSchema = z.object({
  itemEvent: ResolveEventSchema.shape.itemEvent,
});

const itemsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    budgetId: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();

// Apply auth middleware to all routes
itemsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/items - Get all items for a budget
itemsApp.get('/budgets/:budgetId/items', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const isPublic = c.get('isPublic');
  const usePublicPath = c.get('usePublicPath');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);

    const items = usePublicPath
      ? await itemRepository.findByPublicBudget(pgUserId, budgetId)
      : await itemRepository.findByBudgetId(pgUserId, budgetId);

    // Strip bank fields for public budgets (legal requirement)
    if (isPublic) {
      return c.json({ items: stripBankFields(items) });
    }

    return c.json({ items });
  } catch (error) {
    console.error('Error fetching items:', error);
    return c.json({ error: 'Failed to fetch items' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/by-account/:accountId - Get items by account
itemsApp.get(
  '/budgets/:budgetId/items/by-account/:accountId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const accountId = c.req.param('accountId');
    const isPublic = c.get('isPublic');
    const usePublicPath = c.get('usePublicPath');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);

      const items = usePublicPath
        ? await itemRepository.findByPublicBudgetAccountId(
            pgUserId,
            budgetId,
            accountId,
          )
        : await itemRepository.findByAccountId(pgUserId, budgetId, accountId);

      // Strip bank fields for public budgets (legal requirement)
      if (isPublic) {
        return c.json(stripBankFields(items));
      }

      return c.json(items);
    } catch (error) {
      console.error('Error fetching items by account:', error);
      return c.json({ error: 'Failed to fetch items' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/items/by-category/:categoryId - Get items by category
itemsApp.get(
  '/budgets/:budgetId/items/by-category/:categoryId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const categoryId = c.req.param('categoryId');
    const isPublic = c.get('isPublic');
    const usePublicPath = c.get('usePublicPath');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);

      const items = usePublicPath
        ? await itemRepository.findByPublicBudgetCategoryId(
            pgUserId,
            budgetId,
            categoryId,
          )
        : await itemRepository.findByCategoryId(pgUserId, budgetId, categoryId);

      // Strip bank fields for public budgets (legal requirement)
      if (isPublic) {
        return c.json(stripBankFields(items));
      }

      return c.json(items);
    } catch (error) {
      console.error('Error fetching items by category:', error);
      return c.json({ error: 'Failed to fetch items' }, 500);
    }
  },
);

// IMPORTANT: Specific routes MUST come before generic :id routes

// PUT /api/budgets/:budgetId/items/reorder - Reorder items
itemsApp.put(
  '/budgets/:budgetId/items/reorder',
  requireBudgetAccess('edit'),
  jsonValidator(ReorderItemsSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const { items } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      const updatedCount = await itemRepository.reorderItems(
        pgUserId,
        budgetId,
        items,
      );
      return c.json({ success: true, updated: updatedCount });
    } catch (error) {
      console.error('Error reordering items:', error);
      return c.json({ error: 'Failed to reorder items' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/items/update-account-refs - Bulk update account references
itemsApp.put(
  '/budgets/:budgetId/items/update-account-refs',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateAccountRefsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { oldAccountId, newAccountId } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      // pgUserId for RLS, firebaseUid via repository options for SSE routing
      const updatedCount = await itemRepository.updateAccountReferences(
        pgUserId,
        budgetId,
        oldAccountId,
        newAccountId,
      );

      return c.json({ success: true, updatedCount });
    } catch (error) {
      console.error('Error updating account references:', error);
      return c.json({ error: 'Failed to update account references' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/items/update-category-refs - Bulk update category references
itemsApp.put(
  '/budgets/:budgetId/items/update-category-refs',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateCategoryRefsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { oldCategoryId, newCategoryId } = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      const { count: updatedCount } =
        await itemRepository.updateCategoryReferencesWithEvent(
          pgUserId,
          budgetId,
          oldCategoryId,
          newCategoryId,
        );

      return c.json({ success: true, updatedCount });
    } catch (error) {
      console.error('Error updating category references:', error);
      return c.json({ error: 'Failed to update category references' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/items/:id - Get a specific item (MUST come after specific routes)
itemsApp.get(
  '/budgets/:budgetId/items/:id',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const itemId = c.req.param('id');
    const isPublic = c.get('isPublic');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      const item = await itemRepository.findById(pgUserId, itemId, budgetId);
      if (!item) {
        return c.json({ error: 'Item not found' }, 404);
      }

      // Strip bnk field on a published budget for ALL users (legal requirement)
      if (isPublic) {
        const { bnk: _bnk, ...rest } = item;
        return c.json(rest);
      }

      return c.json(item);
    } catch (error) {
      console.error('Error fetching item:', error);
      return c.json({ error: 'Failed to fetch item' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items - Create a new item
itemsApp.post(
  '/budgets/:budgetId/items',
  requireBudgetAccess('edit'),
  jsonValidator(CreateItemSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      // Check resource limit
      const limitCheck = await checkResourceLimit(sql, budgetId, 'items');
      if (!limitCheck.allowed) {
        return c.json(
          {
            error: `Item limit reached (${limitCheck.used}/${limitCheck.limit} per budget).`,
          },
          429,
        );
      }

      // Validate transfer items if category is provided
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId!,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer items must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfer items cannot have transaction tracking enabled
          if (validated.trk) {
            return c.json(
              {
                error:
                  'Transfer items cannot have transaction tracking enabled',
              },
              400,
            );
          }
        }
      }

      const itemRepository = createItemRepository(options);

      // Apply defaults for optional fields
      if (validated.sort === undefined) {
        const existingItems = await itemRepository.findByBudgetId(
          pgUserId,
          budgetId,
        );
        validated.sort =
          existingItems.length > 0
            ? Math.max(
                ...existingItems.filter((i) => i != null).map((i) => i.sort),
              ) + 1
            : 100;
      }

      if (validated.des === undefined) {
        validated.des = '';
      }

      if (validated.auto === undefined) {
        validated.auto = false;
      }

      // Ensure cat has a value (use empty string as default if not provided)
      const itemData = {
        ...validated,
        cat: validated.cat || '',
      };

      const item = await itemRepository.create(
        pgUserId,
        budgetId,
        itemData as Parameters<typeof itemRepository.create>[2],
      );

      return c.json(item, 201);
    } catch (error) {
      // Surface limit errors as 429 (authoritative check in repository transaction)
      if (error instanceof Error && error.message.includes('limit reached')) {
        return c.json({ error: error.message }, 429);
      }
      console.error('Error creating item:', error);
      return c.json({ error: 'Failed to create item' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/items/:id - Update an item
itemsApp.put(
  '/budgets/:budgetId/items/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateItemSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const itemId = c.req.param('id');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      const itemRepository = createItemRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const existingItem = await itemRepository.findById(
        pgUserId,
        itemId,
        budgetId,
      );
      if (!existingItem) {
        return c.json({ error: 'Item not found' }, 404);
      }

      // Validate transfer items if category is being updated
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer items must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.act && validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfer items cannot have transaction tracking enabled
          if (validated.trk) {
            return c.json(
              {
                error:
                  'Transfer items cannot have transaction tracking enabled',
              },
              400,
            );
          }
        }
      }

      // Validate transfer destination if being updated
      if (validated.xfr && validated.act && validated.xfr === validated.act) {
        return c.json(
          {
            error:
              'Transfer destination must be different from source account. Cannot transfer to the same account.',
          },
          400,
        );
      }

      const item = await itemRepository.update(pgUserId, itemId, validated);
      if (!item) {
        return c.json({ error: 'Item not found' }, 404);
      }

      return c.json(item);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating item:', error);
      return c.json({ error: 'Failed to update item' }, 500);
    }
  },
);

// PATCH /api/budgets/:budgetId/items/:id - Partially update an item
itemsApp.patch(
  '/budgets/:budgetId/items/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateItemSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const itemId = c.req.param('id');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');
    const options = getRepositoryOptions(c);

    try {
      const itemRepository = createItemRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const existingItem = await itemRepository.findById(
        pgUserId,
        itemId,
        budgetId,
      );
      if (!existingItem) {
        return c.json({ error: 'Item not found' }, 404);
      }

      // Validate transfer items if category is being updated
      if (validated.cat) {
        const categoryRepository = createCategoryRepository(options);
        const category = await categoryRepository.findById(
          pgUserId,
          validated.cat,
        );

        if (category && category.typ === 'T') {
          // Transfer category requires destination account
          if (!validated.xfr) {
            return c.json(
              {
                error:
                  'Transfer items must specify a destination account (xfr field)',
              },
              400,
            );
          }
          // Transfer destination must be different from source account
          if (validated.act && validated.xfr === validated.act) {
            return c.json(
              {
                error:
                  'Transfer destination must be different from source account. Cannot transfer to the same account.',
              },
              400,
            );
          }
          // Transfer items cannot have transaction tracking enabled
          if (validated.trk) {
            return c.json(
              {
                error:
                  'Transfer items cannot have transaction tracking enabled',
              },
              400,
            );
          }
        }
      }

      // Validate transfer destination if being updated
      if (validated.xfr && validated.act && validated.xfr === validated.act) {
        return c.json(
          {
            error:
              'Transfer destination must be different from source account. Cannot transfer to the same account.',
          },
          400,
        );
      }

      const item = await itemRepository.update(pgUserId, itemId, validated);
      if (!item) {
        return c.json({ error: 'Item not found' }, 404);
      }

      return c.json(item);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating item:', error);
      return c.json({ error: 'Failed to update item' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items/:id/resolve - Mark item position as resolved (deprecated, use /resolve-event)
// Note: Now requires scheduleId since positions are per-schedule
itemsApp.post(
  '/budgets/:budgetId/items/:id/resolve',
  requireBudgetAccess('edit'),
  jsonValidator(MarkPositionSchema.extend({ scheduleId: z.string().uuid() })),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      await itemRepository.markScheduleResolved(
        pgUserId,
        budgetId,
        validated.scheduleId,
        validated.position,
      );
      return c.json({ success: true }, 201);
    } catch (error) {
      console.error('Error resolving item:', error);
      return c.json({ error: 'Failed to resolve item' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items/:id/resolve-event - Atomically resolve item event
// This endpoint performs all resolution operations in a single ACID transaction:
// 1. Marks position as resolved
// 2. Updates account balance
// 3. Creates history record
// 4. Marks change record as in_history (if exists)
itemsApp.post(
  '/budgets/:budgetId/items/:id/resolve-event',
  requireBudgetAccess('edit'),
  jsonValidator(ResolveEventSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const firebaseUser = c.get('user');
    const firebaseUid = firebaseUser?.uid;

    const { itemEvent, status } = c.req.valid('json');

    try {
      console.log('[RESOLVE-EVENT] Starting resolve operation:', {
        itemId: itemEvent.item.id,
        position: itemEvent.pos,
        amount: itemEvent.amt,
        accountId: itemEvent.item.act || itemEvent.change?.act,
        budgetId,
        firebaseUid,
        pgUserId,
      });

      const options = getRepositoryOptions(c);
      const historyRepository = createHistoryRepository(options);

      // This single call does everything in one transaction:
      // - Inserts into item_resolved_positions
      // - Updates account balance
      // - Creates history record
      // - Marks change as in_history if exists
      // - Publishes SSE event with [item, history, account]
      // NOTE: Pass pgUserId for database operations (repository uses firebaseUid from options for SSE routing)
      const historyId = await historyRepository.createHistoryEntry(
        pgUserId,
        budgetId,
        itemEvent,
        (status || ItemEventStatus.Resolved) as
          | ItemEventStatus.Resolved
          | ItemEventStatus.Deleted,
      );

      console.log(
        '[RESOLVE-EVENT] Resolve operation completed successfully, historyId:',
        historyId,
      );
      return c.json({ success: true, historyId });
    } catch (error) {
      console.error('Error resolving item event:', error);
      return c.json({ error: 'Failed to resolve item event' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items/:id/delete-position - Mark item position as deleted (deprecated, use /delete-event)
// Note: Now requires scheduleId since positions are per-schedule
itemsApp.post(
  '/budgets/:budgetId/items/:id/delete-position',
  requireBudgetAccess('edit'),
  jsonValidator(MarkPositionSchema.extend({ scheduleId: z.string().uuid() })),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);
      await itemRepository.markScheduleDeleted(
        pgUserId,
        budgetId,
        validated.scheduleId,
        validated.position,
      );
      return c.json({ success: true });
    } catch (error) {
      console.error('Error marking item as deleted:', error);
      return c.json({ error: 'Failed to mark item as deleted' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/items/:id/delete-event - Atomically delete item event
// This endpoint performs all deletion operations in a single ACID transaction:
// 1. Marks position as deleted
// 2. Creates history record (with status 'D')
// 3. Marks change record as in_history (if exists)
// 4. Publishes SSE event with [item, history]
// Note: Delete operations never affect account balance
itemsApp.post(
  '/budgets/:budgetId/items/:id/delete-event',
  requireBudgetAccess('edit'),
  jsonValidator(DeleteEventSchema),
  async (c) => {
    const budgetId = c.req.param('budgetId');
    const pgUserId = c.get('pgUserId');

    try {
      const { itemEvent } = c.req.valid('json');

      console.log('[DELETE-EVENT] Starting delete operation:', {
        itemId: itemEvent?.item?.id,
        position: itemEvent?.pos,
        budgetId,
        pgUserId,
        hasChange: !!itemEvent?.change,
      });

      const options = getRepositoryOptions(c);
      const historyRepository = createHistoryRepository(options);

      // This single call does everything in one transaction:
      // - Inserts into item_deleted_positions
      // - Creates history record with status 'D'
      // - Marks change as in_history if exists
      // - Publishes SSE event with [item, history] (no account since balance not affected)
      // NOTE: Pass pgUserId for database operations (repository uses firebaseUid from options for SSE routing)
      const historyId = await historyRepository.createHistoryEntry(
        pgUserId,
        budgetId,
        itemEvent,
        ItemEventStatus.Deleted, // Status 'D' for deleted
      );

      console.log(
        '[DELETE-EVENT] Delete operation completed successfully, historyId:',
        historyId,
      );
      return c.json({ success: true, historyId });
    } catch (error) {
      console.error('[DELETE-EVENT] Error deleting item event:', error);
      console.error(
        '[DELETE-EVENT] Error stack:',
        error instanceof Error ? error.stack : 'No stack trace',
      );
      console.error('[DELETE-EVENT] Error details:', {
        name: error instanceof Error ? error.name : 'Unknown',
        message: error instanceof Error ? error.message : String(error),
      });
      return c.json({ error: 'Failed to delete item event' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/items/:id - Delete an item
itemsApp.delete(
  '/budgets/:budgetId/items/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const itemId = c.req.param('id');
    const pgUserId = c.get('pgUserId');

    try {
      const options = getRepositoryOptions(c);
      const itemRepository = createItemRepository(options);

      // RLS check built into findById - will return null if user lacks access
      const item = await itemRepository.findById(pgUserId, itemId, budgetId);
      if (!item) {
        return c.json({ error: 'Item not found' }, 404);
      }

      await itemRepository.delete(pgUserId, budgetId, itemId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting item:', error);
      return c.json({ error: 'Failed to delete item' }, 500);
    }
  },
);

export default itemsApp;
