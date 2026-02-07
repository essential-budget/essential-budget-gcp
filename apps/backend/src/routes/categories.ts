import { Hono } from 'hono';
import { createCategoryRepository, createBudgetRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import {
  CreateCategorySchema,
  UpdateCategorySchema,
  ACCESS_TYPE,
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { checkResourceLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';

const categoriesApp = new Hono<{ Variables: { user: DecodedIdToken; pgUserId: string; budgetId: string } }>();

// Apply auth middleware to all routes
categoriesApp.use('*', authMiddleware);


// GET /api/budgets/:budgetId/categories - Get all categories for a budget (with hierarchy)
categoriesApp.get('/budgets/:budgetId/categories', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  try {
    const options = getRepositoryOptions(c);

    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.findById(budgetId, pgUserId);
    const isPublic = budget?.acc === ACCESS_TYPE.PUBLIC;

    // Check if user has direct access via budget_access (owner/edit/read)
    // If they do, use regular method even for public budgets
    const hasDirectAccess = await budgetRepository.hasDirectAccess(pgUserId, budgetId);

    const categoryRepository = createCategoryRepository(options);

    // Use public path only for users accessing via public_budget_users (not budget_access)
    const usePublicPath = isPublic && !hasDirectAccess;
    const categories = usePublicPath
      ? await categoryRepository.findByPublicBudget(pgUserId, budgetId)
      : await categoryRepository.findByBudgetId(pgUserId, budgetId);

    return c.json({ categories });
  } catch (error) {
    console.error('Error fetching categories:', error);
    return c.json({ error: 'Failed to fetch categories' }, 500);
  }
});

// POST /api/budgets/:budgetId/categories - Create a new category
categoriesApp.post(
  '/budgets/:budgetId/categories',
  requireBudgetAccess('edit'),
  jsonValidator(CreateCategorySchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);

      // Check resource limit
      const limitCheck = await checkResourceLimit(sql, budgetId, 'categories');
      if (!limitCheck.allowed) {
        return c.json({
          error: `Category limit reached (${limitCheck.used}/${limitCheck.limit} per budget).`,
        }, 429);
      }

      const categoryRepository = createCategoryRepository(options);

      // Get current categories to determine sort order if not provided
      if (validated.sort === undefined) {
        const existingCategories = await categoryRepository.findByBudgetId(pgUserId, budgetId);
        // If it has a parent, count siblings; otherwise count root categories
        const siblings = validated.par
          ? existingCategories.filter(cat => cat.par === validated.par)
          : existingCategories.filter(cat => !cat.par);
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
      // Surface limit errors as 429 (authoritative check in repository transaction)
      if (error instanceof Error && error.message.includes('limit reached')) {
        return c.json({ error: error.message }, 429);
      }
      console.error('Error creating category:', error);
      return c.json({ error: 'Failed to create category' }, 500);
    }
  }
);

// PUT /api/budgets/:budgetId/categories/:id - Update a category
categoriesApp.put(
  '/budgets/:budgetId/categories/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateCategorySchema),
  async (c) => {
    const categoryId = c.req.param('id');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const categoryRepository = createCategoryRepository(options);

      const category = await categoryRepository.update(pgUserId, categoryId, validated);
      if (!category) {
        return c.json({ error: 'Category not found' }, 404);
      }

      return c.json(category);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating category:', error);
      return c.json({ error: 'Failed to update category' }, 500);
    }
  }
);

// DELETE /api/budgets/:budgetId/categories/:id - Delete a category (and its children)
categoriesApp.delete('/budgets/:budgetId/categories/:id', requireBudgetAccess('edit'), async (c) => {
  const categoryId = c.req.param('id');
  const pgUserId = c.get('pgUserId');
  const replacementCategoryId = c.req.query('replacementCategoryId'); // Optional replacement category

  try {
    const options = getRepositoryOptions(c);
    const categoryRepository = createCategoryRepository(options);

    await categoryRepository.delete(pgUserId, categoryId, replacementCategoryId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting category:', error);
    return c.json({ error: 'Failed to delete category' }, 500);
  }
});

export default categoriesApp;