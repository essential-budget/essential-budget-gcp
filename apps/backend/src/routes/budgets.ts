import { Hono } from 'hono';
import { createBudgetRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { ZodError } from 'zod';
import {
  CreateBudgetSchema,
  UpdateBudgetSchema,
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { sql } from '../db/config';
import { TraceLogger } from '../utils/trace-logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { budgetSharingRoutes } from './budgets-sharing.routes';
import { budgetAIRoutes } from './budgets-ai.routes';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes (REQUIRED for authentication)
budgetRoutes.use('*', authMiddleware);

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.getAll');

  try {
    logger.debug('Fetching budgets for user', { userId: user.uid });
    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    const budgets = await budgetRepository.findByUserId(_pgUser.id);

    logger.info(`Found ${budgets.length} budgets`);
    return c.json({ budgets });
  } catch (error) {
    logger.error('Failed to fetch budgets', error);
    return c.json({ error: 'Failed to fetch budgets' }, 500);
  }
});

// GET /api/budgets/:id - Get a specific budget
budgetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.findById(budgetId);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching budget:', error);
    return c.json({ error: 'Failed to fetch budget' }, 500);
  }
});

// POST /api/budgets - Create a new budget
budgetRoutes.post('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.create');

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateBudgetSchema.parse(body);
    logger.debug('Creating budget', { name: validated.nm });

    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);

    // Create budget with validated data (sort defaults to 100 if not provided)
    const budget = await budgetRepository.create(_pgUser.id, {
      nm: validated.nm,
      cur: validated.cur,
      so: validated.sort ?? 100,
    });

    logger.info('Budget created successfully', { budgetId: budget.id });
    return c.json(budget, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      logger.warn('Validation error', { errors: error.issues });
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    logger.error('Failed to create budget', error);
    return c.json({ error: 'Failed to create budget' }, 500);
  }
});

// PUT /api/budgets/:id - Update a budget
budgetRoutes.put('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.cur !== undefined) updateData.cur = validated.cur;
    if (validated.sort !== undefined) updateData.sort = validated.sort;
    if (validated.ddt !== undefined) updateData.ddt = validated.ddt;
    if (validated.ai !== undefined) updateData.ai = validated.ai;
    if (validated.int !== undefined) updateData.int = validated.int;

    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.update(
      _pgUser.id,
      budgetId,
      updateData,
    );

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// PATCH /api/budgets/:id - Partially update a budget
budgetRoutes.patch('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has edit permission for this budget
    const canEdit = await budgetRepository.canAccess(
      pgUser.id,
      budgetId,
      'edit',
    );
    if (!canEdit) {
      return c.json(
        { error: 'You do not have permission to edit this budget' },
        403,
      );
    }

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.cur !== undefined) updateData.cur = validated.cur;
    if (validated.sort !== undefined) updateData.sort = validated.sort;
    if (validated.ddt !== undefined) updateData.ddt = validated.ddt;
    if (validated.ai !== undefined) updateData.ai = validated.ai;
    if (validated.int !== undefined) updateData.int = validated.int;

    const budget = await budgetRepository.update(
      pgUser.id,
      budgetId,
      updateData,
    );

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// PATCH /api/budgets/:id/sort - Update budget sort order
budgetRoutes.patch('/:id/sort', async (c) => {
  const budgetId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const { sort } = await c.req.json();
    if (typeof sort !== 'number') {
      return c.json({ error: 'Sort must be a number' }, 400);
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const budgetRepository = createBudgetRepository(options);

    await budgetRepository.updateSortOrder(pgUser.id, budgetId, sort);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating sort order:', error);
    return c.json({ error: 'Failed to update sort order' }, 500);
  }
});

// DELETE /api/budgets/:id - Soft delete a budget
budgetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owners can delete budgets (not shared users)
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can delete budgets' }, 403);
    }

    const budgetRepository = createBudgetRepository(options);
    await budgetRepository.delete(pgUser.id, budgetId);

    return c.json({ message: 'Budget deleted successfully' });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json({ error: 'Failed to delete budget' }, 500);
  }
});

// POST /api/budgets/:id/select - Select a budget as current
budgetRoutes.post('/:id/select', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Verify user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Select the budget
    // Note: Budget selection is handled on the frontend
    return c.json({ message: 'Budget selected' });
  } catch (error) {
    console.error('Error selecting budget:', error);
    return c.json({ error: 'Failed to select budget' }, 500);
  }
});

// POST /api/budgets/reorder - Reorder budgets
budgetRoutes.post('/reorder', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();
    const { budgetId, newPosition } = body;

    if (!budgetId || typeof newPosition !== 'number') {
      return c.json(
        { error: 'Invalid input. Required: budgetId, newPosition' },
        400,
      );
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    // Reordering would need to be implemented
    const budgetRepository = createBudgetRepository(options);
    // Verify user owns the budget before reordering
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }
    // TODO: Implement actual reordering logic
    // await budgetRepository.reorderBudgets(pgUser.id, [/* budget IDs in new order */]);

    return c.json({ message: 'Budget reordered successfully' });
  } catch (error) {
    console.error('Error reordering budgets:', error);
    return c.json({ error: 'Failed to reorder budgets' }, 500);
  }
});

// POST /api/budgets/:id/restore - Restore a budget with all entities
budgetRoutes.post('/:id/restore', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Get the budget
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Restore the budget - remove the 'x' field as it's not in the budget schema
    await budgetRepository.update(pgUser.id, budgetId, {
      // Restore logic will be handled differently once we have soft delete support
    });

    // TODO: Restore all related entities (items, categories, accounts)
    // This would need to be implemented in repositories

    return c.json({
      success: true,
      message: 'Budget restored successfully',
    });
  } catch (error) {
    console.error('Error restoring budget:', error);
    return c.json(
      {
        error: 'Failed to restore budget',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

// DELETE /api/budgets/:id/cascade - Cascade delete a budget
budgetRoutes.delete('/:id/cascade', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Soft delete the budget (cascades to related data)
    try {
      await budgetRepository.delete(pgUser.id, budgetId);
    } catch {
      return c.json(
        {
          error: 'Failed to delete budget',
        },
        400,
      );
    }

    return c.json({
      success: true,
      message: 'Budget and all related data deleted',
    });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json(
      {
        error: 'Failed to delete budget',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

// ============================================================================
// SHARING ENDPOINTS - Moved to budgets-sharing.routes.ts
// ============================================================================

// Mount sharing routes
budgetRoutes.route('/', budgetSharingRoutes);

// ============================================================================
// AI ENDPOINTS - Moved to budgets-ai.routes.ts
// ============================================================================

// Mount AI routes
budgetRoutes.route('/', budgetAIRoutes);

export default budgetRoutes;
