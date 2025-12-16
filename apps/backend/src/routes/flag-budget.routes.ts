import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createFlaggedBudgetRepository } from '../repositories/flagged-budget.repository';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { FlagBudgetRequestSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireBudgetAccess } from '../utils/access-control';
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
 * Endpoints for flagging shared budgets that violate terms of service.
 * Flagging a budget automatically blocks the budget owner.
 */
const flagBudgetRoutes = new Hono<{ Variables: UserContext }>();

// Note: Auth is handled by requireBudgetAccess middleware on individual routes

/**
 * POST /api/budgets/:id/flag
 * Flag a budget for admin review
 *
 * User must have access to the budget (view/edit/owner).
 * Cannot flag your own budget.
 * Automatically blocks the budget owner after flagging.
 */
flagBudgetRoutes.post('/:id/flag', requireBudgetAccess(), async (c) => {
  const pgUserId = c.get('pgUserId');
  const budgetId = c.get('budgetId');
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, FlagBudgetRequestSchema);
    if (!body) return;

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
