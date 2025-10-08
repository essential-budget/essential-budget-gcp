import { Hono } from 'hono';
import { createCategoryRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import {
  CreateCategorySchema,
  UpdateCategorySchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Helper to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string | undefined, options: ReturnType<typeof getRepositoryOptions>) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

const categoriesApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
categoriesApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/categories - Get all categories for a budget (with hierarchy)
categoriesApp.get('/budgets/:budgetId/categories', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);
    const categories = await categoryRepository.findByBudgetId(budgetId);
    return c.json({ categories });
  } catch (error) {
    console.error('Error fetching categories:', error);
    return c.json({ error: 'Failed to fetch categories' }, 500);
  }
});

// GET /api/budgets/:budgetId/categories/root - Get only root categories (no parent)
categoriesApp.get('/budgets/:budgetId/categories/root', async (c) => {
  const budgetId = c.req.param('budgetId');

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);
    const categories = await categoryRepository.findRootCategories(budgetId);
    return c.json(categories);
  } catch (error) {
    console.error('Error fetching root categories:', error);
    return c.json({ error: 'Failed to fetch root categories' }, 500);
  }
});

// GET /api/budgets/:budgetId/categories/:id - Get a specific category
categoriesApp.get('/budgets/:budgetId/categories/:id', async (c) => {
  const categoryId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);
    const category = await categoryRepository.findById(categoryId);
    if (!category) {
      return c.json({ error: 'Category not found' }, 404);
    }
    return c.json(category);
  } catch (error) {
    console.error('Error fetching category:', error);
    return c.json({ error: 'Failed to fetch category' }, 500);
  }
});

// GET /api/budgets/:budgetId/categories/:id/children - Get children of a category
categoriesApp.get('/budgets/:budgetId/categories/:id/children', async (c) => {
  const categoryId = c.req.param('id');

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);
    const children = await categoryRepository.findChildren(categoryId);
    return c.json(children);
  } catch (error) {
    console.error('Error fetching category children:', error);
    return c.json({ error: 'Failed to fetch category children' }, 500);
  }
});

// POST /api/budgets/:budgetId/categories - Create a new category
categoriesApp.post('/budgets/:budgetId/categories', async (c) => {
  const budgetId = c.req.param('budgetId');

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    // Debug: log the incoming data
    console.log('Category creation body:', JSON.stringify(body));
    const validated = CreateCategorySchema.parse(body);

    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    // Get current categories to determine sort order if not provided
    if (validated.sort === undefined) {
      const existingCategories = await categoryRepository.findByBudgetId(budgetId);
      // If it has a parent, count siblings; otherwise count root categories
      const siblings = validated.par
        ? existingCategories.filter(c => c.par === validated.par)
        : existingCategories.filter(c => !c.par);
      validated.sort = siblings.length > 0
        ? Math.max(...siblings.filter(s => s != null).map(s => s.sort)) + 1
        : 100;
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // At this point, sort is guaranteed to be defined (either from request or calculated above)
    const category = await categoryRepository.create(pgUser.id, {
      bgt: budgetId,
      ...validated,
      sort: validated.sort, // Type assertion: sort is now required
    });

    return c.json(category, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating category:', error);
    return c.json({ error: 'Failed to create category' }, 500);
  }
});

// PUT /api/budgets/:budgetId/categories/:id - Update a category
categoriesApp.put('/budgets/:budgetId/categories/:id', async (c) => {
  const categoryId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = UpdateCategorySchema.parse(body);

    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const categoryRepository = createCategoryRepository(options);

    const category = await categoryRepository.update(pgUser.id, categoryId, validated);
    if (!category) {
      return c.json({ error: 'Category not found' }, 404);
    }

    return c.json(category);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating category:', error);
    return c.json({ error: 'Failed to update category' }, 500);
  }
});

// PATCH /api/budgets/:budgetId/categories/:id - Partial update of a category
categoriesApp.patch('/budgets/:budgetId/categories/:id', async (c) => {
  const categoryId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const validated = UpdateCategorySchema.parse(body);

    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const categoryRepository = createCategoryRepository(options);

    const category = await categoryRepository.update(pgUser.id, categoryId, validated);
    if (!category) {
      return c.json({ error: 'Category not found' }, 404);
    }

    return c.json(category);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating category:', error);
    return c.json({ error: 'Failed to update category' }, 500);
  }
});

// PATCH /api/budgets/:budgetId/categories/:id/sort - Update category sort order
categoriesApp.patch('/budgets/:budgetId/categories/:id/sort', async (c) => {
  const categoryId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const { sort } = await c.req.json();
    if (typeof sort !== 'number') {
      return c.json({ error: 'Sort must be a number' }, 400);
    }

    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const categoryRepository = createCategoryRepository(options);

    await categoryRepository.updateSortOrder(pgUser.id, categoryId, sort);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating sort order:', error);
    return c.json({ error: 'Failed to update sort order' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/categories/:id - Delete a category (and its children)
categoriesApp.delete('/budgets/:budgetId/categories/:id', async (c) => {
  const categoryId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const categoryRepository = createCategoryRepository(options);

    await categoryRepository.delete(pgUser.id, categoryId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting category:', error);
    return c.json({ error: 'Failed to delete category' }, 500);
  }
});

export default categoriesApp;