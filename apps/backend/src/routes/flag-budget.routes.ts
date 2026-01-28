import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createFlaggedBudgetRepository } from '../repositories/flagged-budget.repository';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { FlagBudgetRequestSchema, BudgetIdParamSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireAuth } from '../middleware/auth';
import { validateRequestBody } from '../utils/validation-helpers';

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  budgetId: string;
  correlationId?: string;
  startTime?: number;
}

/**
 * Flag Budget Routes
 *
 * Endpoints for flagging budgets that violate terms of service.
 * Flagging a budget automatically blocks the budget owner.
 * Supports both shared budgets (user has access) and public budgets.
 */
const flagBudgetRoutes = new Hono<{ Variables: UserContext }>();

/**
 * POST /api/budgets/:id/flag
 * Flag a budget for admin review
 *
 * User must either have access to the budget OR the budget must be public.
 * Cannot flag your own budget.
 * Automatically blocks the budget owner after flagging.
 */
flagBudgetRoutes.post('/:id/flag', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId')!;
  const budgetIdRaw = c.req.param('id');
  const parsed = BudgetIdParamSchema.safeParse({ budgetId: budgetIdRaw });
  if (!parsed.success) {
    return c.json({ error: 'Invalid budget ID' }, 400);
  }
  const budgetId = parsed.data.budgetId;
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, FlagBudgetRequestSchema);
    if (!body) return;

    // Verify user has access OR budget is public
    const budgetRepo = createBudgetRepository(options);
    const hasAccess = await budgetRepo.canAccess(pgUserId, budgetId, 'view');
    if (!hasAccess) {
      const isPublic = await budgetRepo.isPublic(budgetId);
      if (!isPublic) {
        return c.json({ error: 'Forbidden - Budget not accessible' }, 403);
      }
    }

    const flaggedBudgetRepo = createFlaggedBudgetRepository(options);
    const blockedUserRepo = createBlockedUserRepository(options);

    // Get the budget owner
    const budgetOwnerId = await flaggedBudgetRepo.getBudgetOwnerId(budgetId);

    if (!budgetOwnerId) {
      return c.json({ error: 'Budget owner not found' }, 404);
    }

    // Cannot flag your own budget
    if (budgetOwnerId === pgUserId) {
      return c.json({ error: 'Cannot flag your own budget' }, 400);
    }

    // Check if already flagged by this user
    const alreadyFlagged = await flaggedBudgetRepo.existsForUser(
      pgUserId,
      budgetId
    );

    if (alreadyFlagged) {
      return c.json(
        { error: 'You have already flagged this budget' },
        400
      );
    }

    // Create the flag
    const flag = await flaggedBudgetRepo.create(
      pgUserId,
      budgetId,
      budgetOwnerId,
      body.reason,
      body.comment
    );

    // Auto-block the budget owner
    const isAlreadyBlocked = await blockedUserRepo.blockExists(
      pgUserId,
      budgetOwnerId
    );

    if (!isAlreadyBlocked) {
      await blockedUserRepo.block(
        pgUserId,
        budgetOwnerId,
        'flagged_budget'
      );
    }

    return c.json({
      success: true,
      flag,
      message: 'Budget flagged for review. The user has been blocked.',
    }, 201);
  } catch (error) {
    console.error('Error flagging budget:', error);

    // Handle unique constraint violation (duplicate flag)
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23505'
    ) {
      return c.json(
        { error: 'You have already flagged this budget' },
        400
      );
    }

    return c.json(
      {
        error: 'Failed to flag budget',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500
    );
  }
});

export { flagBudgetRoutes };
