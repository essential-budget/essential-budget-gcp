import { Hono } from 'hono';
import { ItemRepository } from '../repositories/item.repository';
import { authMiddleware } from '../middleware/auth';
import {
  CreateItemSchema,
  UpdateItemSchema,
  MarkPositionSchema,
  AddTransactionHashSchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';

const itemsApp = new Hono<{ Variables: { user: DecodedIdToken } }>();
const itemRepository = new ItemRepository();

// Apply auth middleware to all routes
itemsApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/items - Get all items for a budget
itemsApp.get('/budgets/:budgetId/items', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const items = await itemRepository.findByBudgetId(budgetId);
    return c.json({ items });
  } catch (error) {
    console.error('Error fetching items:', error);
    return c.json({ error: 'Failed to fetch items' }, 500);
  }
});

// GET /api/budgets/:budgetId/items/:id - Get a specific item
itemsApp.get('/budgets/:budgetId/items/:id', async (c) => {
  const itemId = c.req.param('id');

  try {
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

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateItemSchema.parse(body);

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

    const item = await itemRepository.create(budgetId, itemData as Parameters<typeof itemRepository.create>[1]);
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

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);

    const item = await itemRepository.update(itemId, validated);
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

  try {
    const body = await c.req.json();
    const validated = UpdateItemSchema.parse(body);

    const item = await itemRepository.update(itemId, validated);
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

  try {
    await itemRepository.delete(itemId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting item:', error);
    return c.json({ error: 'Failed to delete item' }, 500);
  }
});

export default itemsApp;