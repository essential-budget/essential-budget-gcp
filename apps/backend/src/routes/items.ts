import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { createItemRepository, createHistoryRepository, createCategoryRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { CreateItemSchema, UpdateItemSchema, MarkPositionSchema, ItemEventStatus } from '@my-eb-app/shared';
import { getRepositoryOptions } from '../utils/repository-helpers';

const itemsApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string } }>();

// Apply auth middleware to all routes
itemsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/items - Get all items for a budget
itemsApp.get('/budgets/:budgetId/items', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const items = await itemRepository.findByBudgetId(budgetId);
    return c.json({ items });
  } catch (error) {
    console.error('Error fetching items:', error);
    return c.json({ error: 'Failed to fetch items' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/by-account/:accountId - Get items by account
itemsApp.get('/budgets/:budgetId/items/by-account/:accountId', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const accountId = c.req.param('accountId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const items = await itemRepository.findByAccountId(budgetId, accountId);
    return c.json(items);
  } catch (error) {
    console.error('Error fetching items by account:', error);
    return c.json({ error: 'Failed to fetch items' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/by-category/:categoryId - Get items by category
itemsApp.get('/budgets/:budgetId/items/by-category/:categoryId', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const categoryId = c.req.param('categoryId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const items = await itemRepository.findByCategoryId(budgetId, categoryId);
    return c.json(items);
  } catch (error) {
    console.error('Error fetching items by category:', error);
    return c.json({ error: 'Failed to fetch items' }, 500);
  }
});

// IMPORTANT: Specific routes MUST come before generic :id routes

// PUT /api/budgets/:budgetId/items/reorder - Reorder items
itemsApp.put('/budgets/:budgetId/items/reorder', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');

  try {
    const body = await c.req.json();

    // Validate input
    if (!Array.isArray(body.items)) {
      return c.json({ error: 'Invalid input: items must be an array' }, 400);
    }

    // Each item should have id and sort
    for (const item of body.items) {
      if (!item.id || typeof item.sort !== 'number') {
        return c.json({ error: 'Invalid input: each item must have id and sort number' }, 400);
      }
    }

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const updatedCount = await itemRepository.reorderItems(budgetId, body.items);
    return c.json({ success: true, updated: updatedCount });
  } catch (error) {
    console.error('Error reordering items:', error);
    return c.json({ error: 'Failed to reorder items' }, 500);
  }
});

// PUT /api/budgets/:budgetId/items/update-account-refs - Bulk update account references
itemsApp.put('/budgets/:budgetId/items/update-account-refs', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');

  try {
    const body = await c.req.json();

    // Validate input
    if (!body.oldAccountId) {
      return c.json({ error: 'oldAccountId is required' }, 400);
    }
    if (!body.newAccountId) {
      return c.json({ error: 'newAccountId is required' }, 400);
    }

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const updatedCount = await itemRepository.updateAccountReferences(
      budgetId,
      body.oldAccountId,
      body.newAccountId
    );

    return c.json({ success: true, updatedCount });
  } catch (error) {
    console.error('Error updating account references:', error);
    return c.json({ error: 'Failed to update account references' }, 500);
  }
});

// PUT /api/budgets/:budgetId/items/update-category-refs - Bulk update category references
itemsApp.put('/budgets/:budgetId/items/update-category-refs', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');

  try {
    const body = await c.req.json();

    // Validate input
    if (!body.oldCategoryId) {
      return c.json({ error: 'oldCategoryId is required' }, 400);
    }

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const updatedCount = await itemRepository.updateCategoryReferences(
      budgetId,
      body.oldCategoryId,
      body.newCategoryId
    );

    return c.json({ success: true, updatedCount });
  } catch (error) {
    console.error('Error updating category references:', error);
    return c.json({ error: 'Failed to update category references' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/:id - Get a specific item (MUST come after specific routes)
itemsApp.get('/budgets/:budgetId/items/:id', requireBudgetAccess(), async (c) => {
  const itemId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const item = await itemRepository.findById(itemId);
    if (!item) {
      return c.json({ error: 'Item not found' }, 404);
    }
    return c.json(item);
  } catch (error) {
    console.error('Error fetching item:', error);
    return c.json({ error: 'Failed to fetch item' }, 500);
  }
});

// POST /api/budgets/:budgetId/items - Create a new item
itemsApp.post('/budgets/:budgetId/items', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateItemSchema.parse(body);
    const options = getRepositoryOptions(c);

    // Validate transfer items if category is provided
    if (validated.cat) {
      const categoryRepository = createCategoryRepository(options);
      const category = await categoryRepository.findById(validated.cat);

      if (category && category.typ === 'T') {
        // Transfer category requires destination account
        if (!validated.xfr) {
          return c.json({ error: 'Transfer items must specify a destination account (xfr field)' }, 400);
        }
        // Transfer destination must be different from source account
        if (validated.xfr === validated.act) {
          return c.json({ error: 'Transfer destination must be different from source account. Cannot transfer to the same account.' }, 400);
        }
      }
    }

    const itemRepository = createItemRepository(options);

    // Apply defaults for optional fields
    if (validated.sort === undefined) {
      const existingItems = await itemRepository.findByBudgetId(budgetId);
      validated.sort = existingItems.length > 0
        ? Math.max(...existingItems.filter(i => i != null).map(i => i.sort)) + 1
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
      cat: validated.cat || ''
    };

    const item = await itemRepository.create(pgUserId, budgetId, itemData as Parameters<typeof itemRepository.create>[2]);

    return c.json(item, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating item:', error);
    return c.json({ error: 'Failed to create item' }, 500);
  }
});

// PUT /api/budgets/:budgetId/items/:id - Update an item
itemsApp.put('/budgets/:budgetId/items/:id', requireBudgetAccess('edit'), async (c) => {
  const itemId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);
    const options = getRepositoryOptions(c);

    // Validate transfer items if category is being updated
    if (validated.cat) {
      const categoryRepository = createCategoryRepository(options);
      const category = await categoryRepository.findById(validated.cat);

      if (category && category.typ === 'T') {
        // Transfer category requires destination account
        if (!validated.xfr) {
          return c.json({ error: 'Transfer items must specify a destination account (xfr field)' }, 400);
        }
        // Transfer destination must be different from source account
        if (validated.act && validated.xfr === validated.act) {
          return c.json({ error: 'Transfer destination must be different from source account. Cannot transfer to the same account.' }, 400);
        }
      }
    }

    // Validate transfer destination if being updated
    if (validated.xfr && validated.act && validated.xfr === validated.act) {
      return c.json({ error: 'Transfer destination must be different from source account. Cannot transfer to the same account.' }, 400);
    }

    const itemRepository = createItemRepository(options);
    const item = await itemRepository.update(pgUserId, itemId, validated);
    if (!item) {
      return c.json({ error: 'Item not found' }, 404);
    }

    return c.json(item);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating item:', error);
    return c.json({ error: 'Failed to update item' }, 500);
  }
});

// PATCH /api/budgets/:budgetId/items/:id - Partially update an item
itemsApp.patch('/budgets/:budgetId/items/:id', requireBudgetAccess('edit'), async (c) => {
  const itemId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);
    const options = getRepositoryOptions(c);

    // Validate transfer items if category is being updated
    if (validated.cat) {
      const categoryRepository = createCategoryRepository(options);
      const category = await categoryRepository.findById(validated.cat);

      if (category && category.typ === 'T') {
        // Transfer category requires destination account
        if (!validated.xfr) {
          return c.json({ error: 'Transfer items must specify a destination account (xfr field)' }, 400);
        }
        // Transfer destination must be different from source account
        if (validated.act && validated.xfr === validated.act) {
          return c.json({ error: 'Transfer destination must be different from source account. Cannot transfer to the same account.' }, 400);
        }
      }
    }

    // Validate transfer destination if being updated
    if (validated.xfr && validated.act && validated.xfr === validated.act) {
      return c.json({ error: 'Transfer destination must be different from source account. Cannot transfer to the same account.' }, 400);
    }

    const itemRepository = createItemRepository(options);
    const item = await itemRepository.update(pgUserId, itemId, validated);
    if (!item) {
      return c.json({ error: 'Item not found' }, 404);
    }

    return c.json(item);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating item:', error);
    return c.json({ error: 'Failed to update item' }, 500);
  }
});

// POST /api/budgets/:budgetId/items/:id/resolve - Mark item position as resolved (deprecated, use /resolve-event)
itemsApp.post('/budgets/:budgetId/items/:id/resolve', requireBudgetAccess('edit'), async (c) => {
  const itemId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validated = MarkPositionSchema.parse(body);

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    await itemRepository.markResolved(itemId, validated.position);
    return c.json({ success: true }, 201);
  } catch (error) {
    console.error('Error resolving item:', error);
    return c.json({ error: 'Failed to resolve item' }, 500);
  }
});

// POST /api/budgets/:budgetId/items/:id/resolve-event - Atomically resolve item event
// This endpoint performs all resolution operations in a single ACID transaction:
// 1. Marks position as resolved
// 2. Updates account balance
// 3. Creates history record
// 4. Marks change record as in_history (if exists)
itemsApp.post('/budgets/:budgetId/items/:id/resolve-event', requireBudgetAccess('edit'), async (c) => {
  const _itemId = c.req.param('id');
  const budgetId = c.req.param('budgetId');
  const pgUserId = c.get('pgUserId');
  const firebaseUser = c.get('user');
  const firebaseUid = firebaseUser?.uid;

  try {
    const body = await c.req.json();
    // Body contains the full ItemEvent data needed for history creation
    const { itemEvent, status } = body;

    console.log('[RESOLVE-EVENT] Starting resolve operation:', {
      itemId: itemEvent.item.id,
      position: itemEvent.pos,
      amount: itemEvent.amt,
      accountId: itemEvent.item.act || itemEvent.change?.act,
      budgetId,
      firebaseUid,
      pgUserId
    });

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    // This single call does everything in one transaction:
    // - Inserts into item_resolved_positions
    // - Updates account balance
    // - Creates history record
    // - Marks change as in_history if exists
    // - Publishes SSE event with [item, history, account]
    // NOTE: Pass firebaseUid for SSE routing, pgUserId for database operations
    const historyId = await historyRepository.createHistoryEntry(
      firebaseUid!,
      budgetId,
      itemEvent,
      status || ItemEventStatus.Resolved,
    );

    console.log('[RESOLVE-EVENT] Resolve operation completed successfully, historyId:', historyId);
    return c.json({ success: true, historyId });
  } catch (error) {
    console.error('Error resolving item event:', error);
    return c.json({ error: 'Failed to resolve item event' }, 500);
  }
});

// POST /api/budgets/:budgetId/items/:id/delete-position - Mark item position as deleted (deprecated, use /delete-event)
itemsApp.post('/budgets/:budgetId/items/:id/delete-position', requireBudgetAccess('edit'), async (c) => {
  const itemId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validated = MarkPositionSchema.parse(body);

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    await itemRepository.markDeleted(itemId, validated.position);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error marking item as deleted:', error);
    return c.json({ error: 'Failed to mark item as deleted' }, 500);
  }
});

// POST /api/budgets/:budgetId/items/:id/delete-event - Atomically delete item event
// This endpoint performs all deletion operations in a single ACID transaction:
// 1. Marks position as deleted
// 2. Creates history record (with status 'D')
// 3. Marks change record as in_history (if exists)
// 4. Publishes SSE event with [item, history]
// Note: Delete operations never affect account balance
itemsApp.post('/budgets/:budgetId/items/:id/delete-event', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.req.param('budgetId');
  const firebaseUser = c.get('user');
  const firebaseUid = firebaseUser?.uid;

  try {
    const body = await c.req.json();
    // Body contains the full ItemEvent data needed for history creation
    const { itemEvent } = body;

    console.log('[DELETE-EVENT] Starting delete operation:', {
      itemId: itemEvent?.item?.id,
      position: itemEvent?.pos,
      budgetId,
      firebaseUid,
      hasChange: !!itemEvent?.change,
    });

    if (!itemEvent) {
      console.error('[DELETE-EVENT] Missing itemEvent in request body');
      return c.json({ error: 'Missing itemEvent in request body' }, 400);
    }

    if (!firebaseUid) {
      console.error('[DELETE-EVENT] Missing firebaseUid');
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const options = getRepositoryOptions(c);
    const historyRepository = createHistoryRepository(options);

    // This single call does everything in one transaction:
    // - Inserts into item_deleted_positions
    // - Creates history record with status 'D'
    // - Marks change as in_history if exists
    // - Publishes SSE event with [item, history] (no account since balance not affected)
    // NOTE: Pass firebaseUid for SSE routing
    const historyId = await historyRepository.createHistoryEntry(
      firebaseUid,
      budgetId,
      itemEvent,
      ItemEventStatus.Deleted, // Status 'D' for deleted
    );

    console.log('[DELETE-EVENT] Delete operation completed successfully, historyId:', historyId);
    return c.json({ success: true, historyId });
  } catch (error) {
    console.error('[DELETE-EVENT] Error deleting item event:', error);
    console.error('[DELETE-EVENT] Error stack:', error instanceof Error ? error.stack : 'No stack trace');
    console.error('[DELETE-EVENT] Error details:', {
      name: error instanceof Error ? error.name : 'Unknown',
      message: error instanceof Error ? error.message : String(error),
    });
    return c.json({ error: 'Failed to delete item event' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/items/:id - Delete an item
itemsApp.delete('/budgets/:budgetId/items/:id', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId')!;
  const itemId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    await itemRepository.delete(pgUserId, budgetId, itemId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting item:', error);
    return c.json({ error: 'Failed to delete item' }, 500);
  }
});

export default itemsApp;
