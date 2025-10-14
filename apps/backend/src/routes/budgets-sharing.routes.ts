import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import admin from 'firebase-admin';
import { createBudgetRepository, createUserRepository } from '../repositories';
import {
  ShareBudgetRequestSchema,
  UpdateSharePermissionRequestSchema,
} from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireBudgetAccess } from '../utils/access-control';
import { requireAuth } from '../middleware/auth';
import { validateBudgetIdParam, validateRequestBody } from '../utils/validation-helpers';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  budgetId: string;
  correlationId?: string;
  startTime?: number;
}

// Middleware helper to get or create PostgreSQL user from Firebase auth (for non-context users)
async function ensurePostgresUser(firebaseUid: string, email: string | undefined, options: ReturnType<typeof getRepositoryOptions>) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * Budget Sharing Routes
 *
 * All routes for sharing budgets with other users,
 * including permission management and revocation.
 */
export const budgetSharingRoutes = new Hono<{ Variables: UserContext }>();

// POST /api/budgets/:id/share - Share a budget with another user
budgetSharingRoutes.post('/:id/share', requireBudgetAccess('owner'), async (c) => {
  const user = c.get('user');
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    // Validate request body with Zod
    const body = await validateRequestBody(c, ShareBudgetRequestSchema);
    if (!body) return; // Response already sent by helper

    // Cannot share with yourself
    if (body.email.toLowerCase() === user.email?.toLowerCase()) {
      return c.json({ error: 'Cannot share budget with yourself' }, 400);
    }

    // Check if the user we're sharing with exists in Firebase Auth
    // If they exist, ensure they have a PostgreSQL user record
    let sharedWithUserId: string | null = null;
    try {
      // Try to get the Firebase user by email
      const firebaseUser = await admin.auth().getUserByEmail(body.email);
      if (firebaseUser) {
        // Ensure PostgreSQL user exists for this Firebase user
        const sharedPgUser = await ensurePostgresUser(firebaseUser.uid, firebaseUser.email || body.email, options);
        sharedWithUserId = sharedPgUser.id;
      }
    } catch {
      // User doesn't exist in Firebase yet, that's okay
      // They'll be invited and can accept later
      console.log(`User ${body.email} not found in Firebase, will create invitation`);
    }

    const budgetRepository = createBudgetRepository(options);
    const share = await budgetRepository.shareBudgetWithUser(
      budgetId,
      pgUserId,
      body.email,
      sharedWithUserId,
      body.permission
    );

    return c.json({
      success: true,
      share
    }, 201);
  } catch (error) {
    console.error('Error sharing budget:', error);

    // Handle share limit error with specific status code
    if (error instanceof Error && error.message.includes('Budget sharing limit reached')) {
      return c.json({
        error: 'Budget sharing limit reached',
        details: error.message
      }, 400);
    }

    return c.json({
      error: 'Failed to share budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// GET /api/budgets/:id/shares - Get all shares for a budget
budgetSharingRoutes.get('/:id/shares', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const userRepository = createUserRepository(options);

    // Check user's permission level
    const userPermission = await budgetRepository.getUserPermission(pgUserId, budgetId);

    // Get budget to check visibility setting and if it's public
    const budgetSettings = await budgetRepository.getBudgetVisibilitySettings(budgetId);

    if (!budgetSettings) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    const { shareDetailsVisibleToAll, isPublic, userId: budgetOwnerId } = budgetSettings;

    // For public budgets, return owner information instead of shares
    if (isPublic) {
      const owner = await userRepository.findById(budgetOwnerId);

      if (owner) {
        return c.json([{
          id: owner.id,
          budget_id: budgetId,
          shared_with_user_id: owner.id,
          shared_with_email: owner.eml,
          user_name: owner.nm,
          user_email: owner.eml,
          permission: 'owner',
          is_public_budget: true
        }]);
      }
      return c.json([]);
    }

    // Owners always see full list
    if (userPermission === 'owner') {
      const shares = await budgetRepository.getBudgetShares(budgetId);
      return c.json(shares);
    }

    // For non-owners, check visibility setting
    if (shareDetailsVisibleToAll) {
      // If visibility is enabled, return full list
      const shares = await budgetRepository.getBudgetShares(budgetId);

      // Mark which share belongs to the current user
      const sharesWithMarker = shares.map(share => ({
        ...share,
        is_current_user: share.shared_with_user_id === pgUserId
      }));

      return c.json(sharesWithMarker);
    } else {
      // If visibility is disabled, only return the user's own share info
      const userShares = await budgetRepository.getBudgetShares(budgetId, pgUserId);

      return c.json(userShares);
    }
  } catch (error) {
    console.error('Error fetching budget shares:', error);
    return c.json({
      error: 'Failed to fetch budget shares',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// PATCH /api/budgets/:id/share/:shareUserId - Update share permission
budgetSharingRoutes.patch('/:id/share/:shareUserId', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    // Validate request body with Zod
    const body = await validateRequestBody(c, UpdateSharePermissionRequestSchema);
    if (!body) return; // Response already sent by helper

    const userRepository = createUserRepository(options);
    const budgetRepository = createBudgetRepository(options);

    // Look up the shared user's PostgreSQL ID from their Firebase UID
    const sharedPgUser = await userRepository.findByIdentifier(shareUserFirebaseUid);

    if (!sharedPgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const updated = await budgetRepository.updateSharePermission(
      budgetId,
      sharedPgUser.id,
      body.permission
    );

    if (!updated) {
      return c.json({ error: 'Share not found' }, 404);
    }

    return c.json({
      success: true,
      share: updated
    });
  } catch (error) {
    console.error('Error updating share permission:', error);
    return c.json({
      error: 'Failed to update share permission',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// DELETE /api/budgets/:id/share/:shareUserId - Revoke share
budgetSharingRoutes.delete('/:id/share/:shareUserId', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const shareUserIdentifier = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const budgetRepository = createBudgetRepository(options);

    // Try to find user by Firebase UID or PostgreSQL ID
    const sharedPgUser = await userRepository.findByIdentifier(shareUserIdentifier);

    if (sharedPgUser) {
      // User exists - delete by user ID (for accepted shares)
      const deleted = await budgetRepository.revokeShare(budgetId, sharedPgUser.id);

      if (!deleted) {
        return c.json({ error: 'Share not found' }, 404);
      }

      return c.json({
        success: true,
        message: 'Share revoked successfully'
      });
    } else {
      // No user found - try deleting by email (for pending shares)
      // The shareUserIdentifier might be an email address
      const deleted = await budgetRepository.revokeShareByEmail(budgetId, shareUserIdentifier);

      if (!deleted) {
        return c.json({ error: 'Share not found' }, 404);
      }

      return c.json({
        success: true,
        message: 'Invitation cancelled successfully'
      });
    }
  } catch (error) {
    console.error('Error revoking share:', error);
    return c.json({
      error: 'Failed to revoke share',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// GET /api/budgets/:id/permission - Get current user's permission for this budget
budgetSharingRoutes.get('/:id/permission', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const permission = await budgetRepository.getUserPermission(pgUserId, budgetId);

    return c.json({ permission });
  } catch (error) {
    console.error('Error fetching user permission:', error);
    return c.json({
      error: 'Failed to fetch permission',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// POST /api/budgets/:id/make-public - Make a budget public (deletes all shares)
budgetSharingRoutes.post('/:id/make-public', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const result = await budgetRepository.makeBudgetPublic(pgUserId, budgetId);

    return c.json({
      success: true,
      message: 'Budget is now public',
      deletedShareCount: result.deletedShareCount
    });
  } catch (error) {
    console.error('Error making budget public:', error);

    // Handle specific error cases
    if (error instanceof Error) {
      if (error.message.includes('already public')) {
        return c.json({
          error: 'Budget is already public',
          details: error.message
        }, 400);
      }
      if (error.message.includes('Only the budget owner')) {
        return c.json({
          error: 'Only the budget owner can make it public',
          details: error.message
        }, 403);
      }
    }

    return c.json({
      error: 'Failed to make budget public',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// POST /api/budgets/:id/make-private - Make a budget private
budgetSharingRoutes.post('/:id/make-private', requireBudgetAccess('owner'), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    await budgetRepository.makeBudgetPrivate(pgUserId, budgetId);

    return c.json({
      success: true,
      message: 'Budget is now private'
    });
  } catch (error) {
    console.error('Error making budget private:', error);

    // Handle specific error cases
    if (error instanceof Error) {
      if (error.message.includes('already private')) {
        return c.json({
          error: 'Budget is already private',
          details: error.message
        }, 400);
      }
      if (error.message.includes('Only the budget owner')) {
        return c.json({
          error: 'Only the budget owner can make it private',
          details: error.message
        }, 403);
      }
    }

    return c.json({
      error: 'Failed to make budget private',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// GET /api/budgets/:id/public - Get public budget details (no auth required)
budgetSharingRoutes.get('/:id/public', async (c) => {
  // Validate budget ID parameter
  const budgetId = validateBudgetIdParam(c);
  if (!budgetId) return; // Response already sent by helper

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.getPublicBudgetDetails(budgetId);

    if (!budget) {
      return c.json({
        error: 'Public budget not found',
        details: 'This budget either does not exist or is not public'
      }, 404);
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching public budget:', error);
    return c.json({
      error: 'Failed to fetch public budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// POST /api/budgets/:id/add-public - Add public budget to user's list (requires auth)
budgetSharingRoutes.post('/:id/add-public', requireAuth, async (c) => {
  // Validate budget ID parameter
  const budgetId = validateBudgetIdParam(c);
  if (!budgetId) return; // Response already sent by helper

  const pgUserId = c.get('pgUserId');
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const result = await budgetRepository.addPublicBudget(pgUserId, budgetId);

    return c.json({
      success: true,
      message: 'Public budget added to your list',
      id: result.id
    });
  } catch (error) {
    console.error('Error adding public budget:', error);

    // Handle specific error cases
    if (error instanceof Error) {
      if (error.message.includes('not found')) {
        return c.json({
          error: 'Budget not found',
          details: error.message
        }, 404);
      }
      if (error.message.includes('not public')) {
        return c.json({
          error: 'Budget is not public',
          details: error.message
        }, 400);
      }
      if (error.message.includes('cannot add their own')) {
        return c.json({
          error: 'You cannot add your own budget',
          details: error.message
        }, 400);
      }
    }

    return c.json({
      error: 'Failed to add public budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// DELETE /api/budgets/:id/remove-public - Remove public budget from user's list (requires auth)
budgetSharingRoutes.delete('/:id/remove-public', requireAuth, async (c) => {
  // Validate budget ID parameter
  const budgetId = validateBudgetIdParam(c);
  if (!budgetId) return; // Response already sent by helper

  const pgUserId = c.get('pgUserId');
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const removed = await budgetRepository.removePublicBudget(pgUserId, budgetId);

    if (!removed) {
      return c.json({
        error: 'Public budget not in your list',
        details: 'You have not added this public budget to your list'
      }, 404);
    }

    return c.json({
      success: true,
      message: 'Public budget removed from your list'
    });
  } catch (error) {
    console.error('Error removing public budget:', error);
    return c.json({
      error: 'Failed to remove public budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// GET /api/budgets/:id/has-added - Check if user has added this public budget (requires auth)
budgetSharingRoutes.get('/:id/has-added', requireAuth, async (c) => {
  // Validate budget ID parameter
  const budgetId = validateBudgetIdParam(c);
  if (!budgetId) return; // Response already sent by helper

  const pgUserId = c.get('pgUserId');
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const hasAdded = await budgetRepository.hasAddedPublicBudget(pgUserId, budgetId);

    return c.json({ hasAdded });
  } catch (error) {
    console.error('Error checking if user has added public budget:', error);
    return c.json({
      error: 'Failed to check status',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});
