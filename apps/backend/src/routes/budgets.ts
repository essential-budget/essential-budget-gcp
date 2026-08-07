// coverage-ignore-file: route aggregate, same D-034/D-035 constraint as
// users.ts: no unit test may import this file (it preloads the whole
// sharing/AI/analyze sub-route chain into bun's shared test process, which
// deadlocks the module registry alongside the route tests' process-global
// mocks), so unit coverage cannot see it. Its handlers are exercised by the
// integration suite; the bootstrap handler itself lives in
// budgets-bootstrap.handler.ts with its own unit tests.
import { Hono } from 'hono';
import { createBudgetRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { z } from 'zod';
import {
  CreateBudgetSchema,
  UpdateBudgetSchema,
} from '@my-eb-app/shared/schemas';

// Inline schemas for budget operations
const UpdateUserBudgetSortSchema = z.object({
  sort: z.number(),
});

const ReorderBudgetSchema = z.object({
  budgetId: z.uuid(),
  newPosition: z.number(),
});
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { AuditLogger } from '../services/audit-logger';
import { budgetSharingRoutes } from './budgets-sharing.routes';
import { budgetAIRoutes } from './budgets-ai.routes';
import { budgetAnalyzeRoutes } from './budget-analyze.routes';
import { flagBudgetRoutes } from './flag-budget.routes';
import { getBudgetBootstrapHandler } from './budgets-bootstrap.handler';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
import { sql } from '../db/config';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { checkBudgetCreationLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';
import type { Budget } from '@my-eb-app/shared';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  budgetId: string;
  correlationId?: string;
  startTime?: number;
  // Set by requireBudgetAccess on view-gate routes; on edit/owner gates these
  // are forced to false (public subscribers can't pass those gates and the
  // sole edit-gate consumer of isPublic — PUT /accounts/:id — derives it
  // itself).
  isPublic: boolean;
  usePublicPath: boolean;
  // Set by requireBudgetAccess on view gates only: the budget row it already
  // fetched for the public-path resolution, reusable by read-only routes.
  budget?: Budget;
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes (REQUIRED for authentication)
budgetRoutes.use('*', authMiddleware);

// GET /api/budgets/:id/bootstrap - Get initial budget entry state in one
// request. The handler lives in budgets-bootstrap.handler.ts (see its header
// comment): its route test exercises it directly, because importing THIS
// aggregate file from a test preloads the whole sub-route chain into bun's
// shared test process and steals every later route test's mock.module race
// (D-035).
budgetRoutes.get(
  '/:id/bootstrap',
  requireBudgetAccess(),
  getBudgetBootstrapHandler,
);

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.getAll');

  try {
    logger.debug('Fetching budgets for user', { userId: user.uid });
    const _pgUser = await getAuthenticatedPgUser(c, options);

    // Budget list and creation-limit usage are independent: run them in
    // parallel (the limit count needs the subscription tier first, so those
    // two stay chained inside the second branch).
    const budgetRepository = createBudgetRepository(options);
    const subscriptionService = createSubscriptionService(options);
    const [budgets, limitCheck] = await Promise.all([
      budgetRepository.findByUserId(_pgUser.id, _pgUser.eml),
      subscriptionService
        .getSubscriptionStatus(_pgUser.id)
        .then(({ isPremium }) =>
          checkBudgetCreationLimit(sql, _pgUser.id, isPremium),
        ),
    ]);

    logger.info(`Found ${budgets.length} budgets`);
    return c.json({
      budgets,
      budgetCreationUsage: {
        used: limitCheck.used,
        limit: limitCheck.limit,
      },
    });
  } catch (error) {
    logger.error('Failed to fetch budgets', error);
    return c.json({ error: 'Failed to fetch budgets' }, 500);
  }
});

// GET /api/budgets/:id - Get a specific budget
budgetRoutes.get('/:id', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.findById(budgetId);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching budget:', error);
    return c.json({ error: 'Failed to fetch budget' }, 500);
  }
});

// POST /api/budgets - Create a new budget
budgetRoutes.post('/', jsonValidator(CreateBudgetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.create');

  try {
    const validated = c.req.valid('json');
    logger.debug('Creating budget', { name: validated.nm });

    const _pgUser = await getAuthenticatedPgUser(c, options);

    // Get premium status for limit enforcement (checked atomically inside transaction)
    const subscriptionService = createSubscriptionService(options);
    const { isPremium } = await subscriptionService.getSubscriptionStatus(
      _pgUser.id,
    );

    const budgetRepository = createBudgetRepository(options);

    // Create budget with validated data
    // Limit check + log insert happen atomically inside the repository transaction
    // User-specific sort order is automatically created by database trigger
    const budget = await budgetRepository.create(
      _pgUser.id,
      {
        nm: validated.nm,
        cur: validated.cur,
        // Receipts-first container (D2/D5): create is the only path that can
        // set the flag; UpdateBudgetSchema excludes it so it never flips.
        receiptsFirst: validated.receiptsFirst,
      },
      isPremium,
    );

    logger.info('Budget created successfully', { budgetId: budget.id });
    return c.json(budget, 201);
  } catch (error) {
    // Surface limit errors as 429
    if (
      error instanceof Error &&
      error.message.includes('budget creation limit reached')
    ) {
      return c.json({ error: error.message }, 429);
    }
    logger.error('Failed to create budget', error);
    return c.json({ error: 'Failed to create budget' }, 500);
  }
});

// PUT /api/budgets/:id - Update a budget (owner only)
budgetRoutes.put(
  '/:id',
  requireBudgetAccess('owner'),
  jsonValidator(UpdateBudgetSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    const options = getRepositoryOptions(c);

    try {
      const validated = c.req.valid('json');

      // Note: Access level changes (private/shared/public) use dedicated endpoints:
      // POST /api/budgets/:id/make-private
      // POST /api/budgets/:id/make-shared
      // POST /api/budgets/:id/make-public

      const budgetRepository = createBudgetRepository(options);
      const budget = await budgetRepository.update(
        pgUserId,
        budgetId,
        validated,
      );

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      return c.json(budget);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating budget:', error);
      // Check for validation errors (user-friendly messages)
      if (error instanceof Error) {
        if (
          error.message.includes('Theme not found or not accessible') ||
          error.message.includes('Icon set not found or not accessible')
        ) {
          return c.json({ error: error.message }, 400);
        }
        // Cannot disable sharing while other owners exist
        if (error.message.includes('Cannot disable sharing')) {
          return c.json({ error: error.message }, 400);
        }
        // Only owners can toggle sharing
        if (
          error.message.includes(
            'Only budget owners can enable or disable sharing',
          )
        ) {
          return c.json({ error: error.message }, 403);
        }
        // Only owners can change share visibility settings
        if (
          error.message.includes(
            'Only budget owners can change share visibility settings',
          )
        ) {
          return c.json({ error: error.message }, 403);
        }
      }
      return c.json({ error: 'Failed to update budget' }, 500);
    }
  },
);

// PATCH /api/budgets/:id - Partially update a budget (owner only)
budgetRoutes.patch(
  '/:id',
  requireBudgetAccess('owner'),
  jsonValidator(UpdateBudgetSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    const options = getRepositoryOptions(c);

    try {
      const validated = c.req.valid('json');

      // Note: Access level changes (private/shared/public) use dedicated endpoints:
      // POST /api/budgets/:id/make-private
      // POST /api/budgets/:id/make-shared
      // POST /api/budgets/:id/make-public

      const budgetRepository = createBudgetRepository(options);
      const budget = await budgetRepository.update(
        pgUserId,
        budgetId,
        validated,
      );

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      return c.json(budget);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating budget:', error);
      // Check for validation errors (user-friendly messages)
      if (error instanceof Error) {
        if (
          error.message.includes('Theme not found or not accessible') ||
          error.message.includes('Icon set not found or not accessible')
        ) {
          return c.json({ error: error.message }, 400);
        }
        // Cannot disable sharing while other owners exist
        if (error.message.includes('Cannot disable sharing')) {
          return c.json({ error: error.message }, 400);
        }
        // Only owners can toggle sharing
        if (
          error.message.includes(
            'Only budget owners can enable or disable sharing',
          )
        ) {
          return c.json({ error: error.message }, 403);
        }
        // Only owners can change share visibility settings
        if (
          error.message.includes(
            'Only budget owners can change share visibility settings',
          )
        ) {
          return c.json({ error: error.message }, 403);
        }
      }
      return c.json({ error: 'Failed to update budget' }, 500);
    }
  },
);

// PATCH /api/budgets/:id/my-sort - Update user's sort order for a budget
// This is a user preference and only requires VIEW access, not EDIT
budgetRoutes.patch(
  '/:id/my-sort',
  requireBudgetAccess('view'),
  jsonValidator(UpdateUserBudgetSortSchema),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    const options = getRepositoryOptions(c);

    try {
      const { sort } = c.req.valid('json');

      const budgetRepository = createBudgetRepository(options);
      await budgetRepository.updateUserBudgetSort(pgUserId, budgetId, sort);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error updating user budget sort:', error);
      return c.json({ error: 'Failed to update sort order' }, 500);
    }
  },
);

// DELETE /api/budgets/:id - Soft delete a budget
budgetRoutes.delete('/:id', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    // Delete log insert happens atomically inside the repository transaction
    await budgetRepository.delete(pgUserId, budgetId);

    AuditLogger.logBudgetDeleted({
      userId: pgUserId,
      budgetId,
      correlationId: getCorrelationId(c),
    });

    return c.json({ message: 'Budget deleted successfully' });
  } catch (error) {
    console.error('Error deleting budget:', error);

    // Return more detailed error message for debugging
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    console.error('Detailed error:', {
      budgetId,
      pgUserId,
      firebaseUid: options.firebaseUid,
      errorMessage,
      stack: error instanceof Error ? error.stack : undefined,
    });

    return c.json(
      {
        error: 'Failed to delete budget',
        details: errorMessage,
      },
      500,
    );
  }
});

// POST /api/budgets/:id/select - Select a budget as current
budgetRoutes.post('/:id/select', requireBudgetAccess(), async (c) => {
  // Budget selection is handled on the frontend
  return c.json({ message: 'Budget selected' });
});

// POST /api/budgets/reorder - Reorder budgets
budgetRoutes.post('/reorder', jsonValidator(ReorderBudgetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const { budgetId } = c.req.valid('json');

    const pgUser = await getAuthenticatedPgUser(c, options);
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

// POST /api/budgets/:id/restore - Restore a budget with all entities (owner only)
budgetRoutes.post('/:id/restore', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);

    // Get the budget
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Restore the budget - remove the 'x' field as it's not in the budget schema
    await budgetRepository.update(pgUserId, budgetId, {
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
budgetRoutes.delete('/:id/cascade', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);

    // Soft delete the budget (cascades to related data)
    try {
      await budgetRepository.delete(pgUserId, budgetId);
    } catch {
      return c.json(
        {
          error: 'Failed to delete budget',
        },
        400,
      );
    }

    AuditLogger.logBudgetDeleted({
      userId: pgUserId,
      budgetId,
      correlationId: getCorrelationId(c),
    });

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
// OWNERSHIP ENDPOINTS
// ============================================================================

// GET /api/budgets/:id/owner-count - Get count of accepted owners
budgetRoutes.get('/:id/owner-count', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const ownerCount = await budgetRepository.getOwnerCount(budgetId);

    return c.json({ budgetId, ownerCount });
  } catch (error) {
    console.error('Error fetching owner count:', error);
    return c.json({ error: 'Failed to fetch owner count' }, 500);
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

// Mount the analyze route directly (not inside budgets-ai.routes): keeping
// budget-analyze.routes out of budgets-ai.routes' import graph means its own
// route test is the only test-process importer, so that test's module stubs
// cannot lose the process-wide initialization race to a sibling (D-035).
budgetRoutes.route('/', budgetAnalyzeRoutes);

// ============================================================================
// FLAG ENDPOINTS - For reporting budget policy violations
// ============================================================================

// Mount flag routes
budgetRoutes.route('/', flagBudgetRoutes);

export default budgetRoutes;
