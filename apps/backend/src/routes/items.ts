import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository, createItemRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { z, ZodError } from 'zod';
import { CreateItemSchema, UpdateItemSchema } from '@my-eb-app/shared';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Helper to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string | undefined, options: ReturnType<typeof getRepositoryOptions>) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

// Additional schemas
const MarkPositionSchema = z.object({ position: z.number() });
const AddTransactionHashSchema = z.object({ hash: z.string(), date: z.date() });

const itemsApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
itemsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/items - Get all items for a budget
itemsApp.get('/budgets/:budgetId/items', async (c) => {
  const budgetId = c.req.param('budgetId');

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

// IMPORTANT: Specific routes MUST come before generic :id routes

// GET /api/budgets/:budgetId/items/by-account/:accountId - Get items by account
itemsApp.get('/budgets/:budgetId/items/by-account/:accountId', async (c) => {
  const budgetId = c.req.param('budgetId');
  const accountId = c.req.param('accountId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const items = await itemRepository.findByAccountId(budgetId, accountId);
    return c.json(items);  // Return array directly, not wrapped in object
  } catch (error) {
    console.error('Error fetching items by account:', error);
    return c.json({ error: 'Failed to fetch items by account' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/by-category/:categoryId - Get items by category
itemsApp.get('/budgets/:budgetId/items/by-category/:categoryId', async (c) => {
  const budgetId = c.req.param('budgetId');
  const categoryId = c.req.param('categoryId');

  try {
    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    const items = await itemRepository.findByCategoryId(budgetId, categoryId);
    return c.json(items);  // Return array directly, not wrapped in object
  } catch (error) {
    console.error('Error fetching items by category:', error);
    return c.json({ error: 'Failed to fetch items by category' }, 500);
  }
});

// PUT /api/budgets/:budgetId/items/reorder - Reorder items
itemsApp.put('/budgets/:budgetId/items/reorder', async (c) => {
  const budgetId = c.req.param('budgetId');

  const options = getRepositoryOptions(c);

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

    const itemRepository = createItemRepository(options);
    const updatedCount = await itemRepository.reorderItems(budgetId, body.items);
    return c.json({ success: true, updated: updatedCount });
  } catch (error) {
    console.error('Error reordering items:', error);
    return c.json({ error: 'Failed to reorder items' }, 500);
  }
});

// PUT /api/budgets/:budgetId/items/update-account-refs - Bulk update account references
itemsApp.put('/budgets/:budgetId/items/update-account-refs', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const body = await c.req.json();

    // Validate input
    if (!body.oldAccountId) {
      return c.json({ error: 'oldAccountId is required' }, 400);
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
itemsApp.put('/budgets/:budgetId/items/update-category-refs', async (c) => {
  const budgetId = c.req.param('budgetId');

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
itemsApp.get('/budgets/:budgetId/items/:id', async (c) => {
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
itemsApp.post('/budgets/:budgetId/items', async (c) => {
  const budgetId = c.req.param('budgetId');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateItemSchema.parse(body);
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Create repository instance with correlation ID from context
    const itemRepository = createItemRepository(options);

    // Get current items to determine sort order if not provided
    if (validated.sort === undefined) {
      const existingItems = await itemRepository.findByBudgetId(budgetId);
      validated.sort = existingItems.length + 1;
    }

    // Ensure cat has a value (use empty string as default if not provided)
    const itemData = {
      ...validated,
      cat: validated.cat || ''
    };

    const item = await itemRepository.create(pgUser.id, budgetId, itemData as Parameters<typeof itemRepository.create>[2]);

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
itemsApp.put('/budgets/:budgetId/items/:id', async (c) => {
  const itemId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const itemRepository = createItemRepository(options);
    const item = await itemRepository.update(pgUser.id, itemId, validated);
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
itemsApp.patch('/budgets/:budgetId/items/:id', async (c) => {
  const itemId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const itemRepository = createItemRepository(options);
    const item = await itemRepository.update(pgUser.id, itemId, validated);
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

// POST /api/budgets/:budgetId/items/:id/resolve - Mark item position as resolved
itemsApp.post('/budgets/:budgetId/items/:id/resolve', async (c) => {
  const itemId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validated = MarkPositionSchema.parse(body);

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    await itemRepository.markResolved(itemId, validated.position);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error resolving item:', error);
    return c.json({ error: 'Failed to resolve item' }, 500);
  }
});

// POST /api/budgets/:budgetId/items/:id/delete-position - Mark item position as deleted
itemsApp.post('/budgets/:budgetId/items/:id/delete-position', async (c) => {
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

// POST /api/budgets/:budgetId/items/:id/transaction-hash - Add transaction hash for duplicate detection
itemsApp.post('/budgets/:budgetId/items/:id/transaction-hash', async (c) => {
  const itemId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validated = AddTransactionHashSchema.parse(body);

    const options = getRepositoryOptions(c);
    const itemRepository = createItemRepository(options);
    await itemRepository.addTransactionHash(itemId, validated.hash, validated.date);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error adding transaction hash:', error);
    return c.json({ error: 'Failed to add transaction hash' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/items/:id - Delete an item
itemsApp.delete('/budgets/:budgetId/items/:id', async (c) => {
  const itemId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const itemRepository = createItemRepository(options);
    await itemRepository.delete(pgUser.id, itemId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting item:', error);
    return c.json({ error: 'Failed to delete item' }, 500);
  }
});

export default itemsApp;
