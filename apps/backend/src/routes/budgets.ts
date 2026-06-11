import { Hono } from 'hono';
import {
  createAccountRepository,
  createBudgetRepository,
  createCategoryRepository,
  createItemEventChangeRepository,
  createItemRepository,
} from '../repositories';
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
import { flagBudgetRoutes } from './flag-budget.routes';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
import { sql } from '../db/config';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { checkBudgetCreationLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { maskAccountNames, stripBankFields } from '../utils/data-transformers';
import type {
  Account,
  Budget,
  BudgetPermission,
  Category,
  Item,
  ItemEventChange,
} from '@my-eb-app/shared';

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

const BudgetBootstrapIncludeSchema = z.enum([
  'permission',
  'accounts',
  'categories',
  'items',
  'changes',
]);

type BudgetBootstrapInclude = z.infer<typeof BudgetBootstrapIncludeSchema>;

const DEFAULT_BUDGET_BOOTSTRAP_INCLUDES: readonly BudgetBootstrapInclude[] = [
  'permission',
  'accounts',
  'categories',
  'items',
  'changes',
];

interface BudgetBootstrapResponse {
  budget: Budget;
  permission?: BudgetPermission;
  accounts?: Account[];
  categories?: Category[];
  items?: Item[];
  changes?: ItemEventChange[];
}

class InvalidBootstrapIncludeError extends Error {
  constructor(public readonly include: string) {
    super(`Invalid bootstrap include: ${include}`);
    this.name = 'InvalidBootstrapIncludeError';
  }
}

function parseBudgetBootstrapIncludes(c: {
  req: { queries: (key: string) => string[] | undefined };
}): Set<BudgetBootstrapInclude> {
  const requested = c.req.queries('include');

  if (!requested || requested.length === 0) {
    return new Set(DEFAULT_BUDGET_BOOTSTRAP_INCLUDES);
  }

  const includes = new Set<BudgetBootstrapInclude>();
  for (const raw of requested) {
    const parsed = BudgetBootstrapIncludeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new InvalidBootstrapIncludeError(raw);
    }
    includes.add(parsed.data);
  }

  return includes;
}

// Apply auth middleware to all routes (REQUIRED for authentication)
budgetRoutes.use('*', authMiddleware);

// GET /api/budgets/:id/bootstrap - Get initial budget entry state in one request
budgetRoutes.get('/:id/bootstrap', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const isPublic = c.get('isPublic');
  const usePublicPath = c.get('usePublicPath');
  const options = getRepositoryOptions(c);

  try {
    const includes = parseBudgetBootstrapIncludes(c);
    const budgetRepository = createBudgetRepository(options);
    // requireBudgetAccess (view gate) already fetched this exact budget row;
    // fall back to a fresh fetch only if the middleware didn't stash it.
    const budget =
      c.get('budget') ?? (await budgetRepository.findById(budgetId, pgUserId));

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    const response: BudgetBootstrapResponse = { budget };
    const tasks: Promise<void>[] = [];

    if (includes.has('permission')) {
      // findById already computed the caller's permission as a subquery
      // (budget.perm); the previous getUserPermission call re-derived it
      // with up to 3 sequential fn_user_can_access_budget round-trips.
      if (budget.perm) {
        response.permission = budget.perm;
      } else {
        tasks.push(
          budgetRepository
            .getUserPermission(pgUserId, budgetId)
            .then((permission) => {
              response.permission = permission;
            }),
        );
      }
    }

    if (includes.has('accounts')) {
      const accountRepository = createAccountRepository(options);
      tasks.push(
        (usePublicPath
          ? accountRepository.findByPublicBudget(pgUserId, budgetId)
          : accountRepository.findByBudgetId(pgUserId, budgetId)
        ).then((accounts) => {
          // Mask only for public viewers (no direct budget_access). Owners
          // and editors see real names so they can manage accounts.
          response.accounts = usePublicPath
            ? maskAccountNames(accounts)
            : accounts;
        }),
      );
    }

    if (includes.has('categories')) {
      const categoryRepository = createCategoryRepository(options);
      tasks.push(
        (usePublicPath
          ? categoryRepository.findByPublicBudget(pgUserId, budgetId)
          : categoryRepository.findByBudgetId(pgUserId, budgetId)
        ).then((categories) => {
          response.categories = categories;
        }),
      );
    }

    if (includes.has('items')) {
      const itemRepository = createItemRepository(options);
      // stripBankFields filters nulls, which also normalises the
      // (Item | null)[] shape returned by findByPublicBudget. For public
      // budgets we always strip — same rule as the /items route.
      const loadItems = usePublicPath
        ? itemRepository.findByPublicBudget(pgUserId, budgetId)
        : itemRepository.findByBudgetId(pgUserId, budgetId);
      tasks.push(
        loadItems.then((items) => {
          response.items = isPublic
            ? stripBankFields(items)
            : (items as Item[]);
        }),
      );
    }

    if (includes.has('changes')) {
      const changeRepository = createItemEventChangeRepository(options);
      tasks.push(
        (usePublicPath
          ? changeRepository.findByPublicBudget(pgUserId, budgetId)
          : changeRepository.findByBudgetId(pgUserId, budgetId)
        ).then((changes) => {
          response.changes = changes;
        }),
      );
    }

    await Promise.all(tasks);
    return c.json(response);
  } catch (error) {
    if (error instanceof InvalidBootstrapIncludeError) {
      return c.json(
        { error: 'Invalid bootstrap include', include: error.include },
        400,
      );
    }
    console.error('Error fetching budget bootstrap:', error);
    return c.json({ error: 'Failed to fetch budget bootstrap' }, 500);
  }
});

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

// ============================================================================
// FLAG ENDPOINTS - For reporting budget policy violations
// ============================================================================

// Mount flag routes
budgetRoutes.route('/', flagBudgetRoutes);

export default budgetRoutes;
