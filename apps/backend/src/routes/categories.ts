import { Hono } from 'hono';
import { createCategoryRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator, queryValidator } from '../utils/validation-helpers';
import {
  CreateCategorySchema,
  UpdateCategorySchema,
  DeleteCategoryQuerySchema,
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { checkResourceLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { isCategoryError } from '../errors/category.errors';

const categoriesApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    budgetId: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();

// Apply auth middleware to all routes
categoriesApp.use('*', authMiddleware);

/**
 * Categories are two levels deep: a top-level category and its subcategories.
 * The UI enforces this (CategoriesView MAX_CATEGORY_LEVEL), but nothing did
 * server-side, so any client could build a third level that no screen can
 * render or edit back out. Rejects the two ways to reach depth 3:
 * parenting under a subcategory, and parenting a category that already has
 * children of its own.
 *
 * Returns an error message when the move is illegal, or null when it is fine.
 */
async function checkCategoryDepth(
  categoryRepository: ReturnType<typeof createCategoryRepository>,
  pgUserId: string,
  budgetId: string,
  parentId: string,
  categoryId?: string,
): Promise<string | null> {
  const categories = await categoryRepository.findByBudgetId(
    pgUserId,
    budgetId,
  );

  const parent = categories.find((cat) => cat.id === parentId);
  if (!parent) {
    return 'Parent category not found.';
  }
  if (parent.par) {
    return 'Categories can only be nested two levels deep.';
  }
  if (categoryId && categories.some((cat) => cat.par === categoryId)) {
    return "Move or delete this category's subcategories before nesting it.";
  }
  if (categoryId && categoryId === parentId) {
    return 'A category cannot be its own parent.';
  }

  return null;
}

// GET /api/budgets/:budgetId/categories - Get all categories for a budget (with hierarchy)
categoriesApp.get(
  '/budgets/:budgetId/categories',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const usePublicPath = c.get('usePublicPath');

    try {
      const options = getRepositoryOptions(c);
      const categoryRepository = createCategoryRepository(options);

      const categories = usePublicPath
        ? await categoryRepository.findByPublicBudget(pgUserId, budgetId)
        : await categoryRepository.findByBudgetId(pgUserId, budgetId);

      return c.json({ categories });
    } catch (error) {
      console.error('Error fetching categories:', error);
      return c.json({ error: 'Failed to fetch categories' }, 500);
    }
  },
);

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
        return c.json(
          {
            error: `Category limit reached (${limitCheck.used}/${limitCheck.limit} per budget).`,
          },
          429,
        );
      }

      const categoryRepository = createCategoryRepository(options);

      if (validated.par) {
        const depthError = await checkCategoryDepth(
          categoryRepository,
          pgUserId,
          budgetId,
          validated.par,
        );
        if (depthError) {
          return c.json({ error: depthError }, 400);
        }
      }

      // Get current categories to determine sort order if not provided
      if (validated.sort === undefined) {
        const existingCategories = await categoryRepository.findByBudgetId(
          pgUserId,
          budgetId,
        );
        // If it has a parent, count siblings; otherwise count root categories
        const siblings = validated.par
          ? existingCategories.filter((cat) => cat.par === validated.par)
          : existingCategories.filter((cat) => !cat.par);
        validated.sort =
          siblings.length > 0
            ? Math.max(
                ...siblings.filter((s) => s != null).map((s) => s.sort),
              ) + 1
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
  },
);

// PUT /api/budgets/:budgetId/categories/:id - Update a category
categoriesApp.put(
  '/budgets/:budgetId/categories/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateCategorySchema),
  async (c) => {
    const categoryId = c.req.param('id');
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const validated = c.req.valid('json');

    try {
      const options = getRepositoryOptions(c);
      const categoryRepository = createCategoryRepository(options);

      if (validated.par) {
        const depthError = await checkCategoryDepth(
          categoryRepository,
          pgUserId,
          budgetId,
          validated.par,
          categoryId,
        );
        if (depthError) {
          return c.json({ error: depthError }, 400);
        }
      }

      const category = await categoryRepository.update(
        pgUserId,
        categoryId,
        validated,
      );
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
  },
);

// DELETE /api/budgets/:budgetId/categories/:id - Delete a category, moving its
// flows to ?replacementCategoryId. A category with subcategories, or with flows
// and no valid replacement, is refused and nothing changes.
categoriesApp.delete(
  '/budgets/:budgetId/categories/:id',
  requireBudgetAccess('edit'),
  queryValidator(DeleteCategoryQuerySchema),
  async (c) => {
    const categoryId = c.req.param('id');
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const { replacementCategoryId } = c.req.valid('query');

    try {
      const options = getRepositoryOptions(c);
      const categoryRepository = createCategoryRepository(options);

      await categoryRepository.delete(
        pgUserId,
        budgetId,
        categoryId,
        replacementCategoryId,
      );
      return c.json({ success: true });
    } catch (error) {
      if (isCategoryError(error)) {
        return c.json(error.toResponseBody(), error.statusCode);
      }
      console.error('Error deleting category:', error);
      return c.json({ error: 'Failed to delete category' }, 500);
    }
  },
);

export default categoriesApp;
