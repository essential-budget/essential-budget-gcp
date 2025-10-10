import { Hono } from 'hono';
import { createCategoryRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import {
  CreateCategorySchema,
  UpdateCategorySchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

const categoriesApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string } }>();

// Apply auth middleware to all routes
categoriesApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/categories - Get all categories for a budget (with hierarchy)
categoriesApp.get('/budgets/:budgetId/categories', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');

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
categoriesApp.get('/budgets/:budgetId/categories/root', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');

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
categoriesApp.get('/budgets/:budgetId/categories/:id', requireBudgetAccess(), async (c) => {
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
categoriesApp.get('/budgets/:budgetId/categories/:id/children', requireBudgetAccess(), async (c) => {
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
categoriesApp.post('/budgets/:budgetId/categories', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateCategorySchema.parse(body);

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

    const category = await categoryRepository.create(pgUserId, {
      bgt: budgetId,
      ...validated,
      sort: validated.sort,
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
categoriesApp.put('/budgets/:budgetId/categories/:id', requireBudgetAccess('edit'), async (c) => {
  const categoryId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const body = await c.req.json();
    const validated = UpdateCategorySchema.parse(body);

    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    const category = await categoryRepository.update(pgUserId, categoryId, validated);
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
categoriesApp.patch('/budgets/:budgetId/categories/:id', requireBudgetAccess('edit'), async (c) => {
  const categoryId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const body = await c.req.json();
    const validated = UpdateCategorySchema.parse(body);

    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    const category = await categoryRepository.update(pgUserId, categoryId, validated);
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
categoriesApp.patch('/budgets/:budgetId/categories/:id/sort', requireBudgetAccess('edit'), async (c) => {
  const categoryId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const { sort } = await c.req.json();
    if (typeof sort !== 'number') {
      return c.json({ error: 'Sort must be a number' }, 400);
    }

    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    await categoryRepository.updateSortOrder(pgUserId, categoryId, sort);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating sort order:', error);
    return c.json({ error: 'Failed to update sort order' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/categories/:id - Delete a category (and its children)
categoriesApp.delete('/budgets/:budgetId/categories/:id', requireBudgetAccess('edit'), async (c) => {
  const categoryId = c.req.param('id');
  const pgUserId = c.get('pgUserId');

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    await categoryRepository.delete(pgUserId, categoryId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting category:', error);
    return c.json({ error: 'Failed to delete category' }, 500);
  }
});

export default categoriesApp;