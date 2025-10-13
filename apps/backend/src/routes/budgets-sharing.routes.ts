import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import admin from 'firebase-admin';
import { createBudgetRepository, createUserRepository } from '../repositories';
import { ShareBudgetRequestSchema, UpdateSharePermissionRequestSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireBudgetAccess } from '../utils/access-control';
import { sql } from '../db/config';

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
    const bodyData = await c.req.json();
    const validation = ShareBudgetRequestSchema.safeParse(bodyData);

    if (!validation.success) {
      return c.json({
        error: 'Invalid request data',
        details: validation.error.issues.map(i => i.message).join(', ')
      }, 400);
    }

    const body = validation.data;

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

    // Check user's permission level
    const userPermission = await budgetRepository.getUserPermission(pgUserId, budgetId);

    // Get budget to check visibility setting
    const [budget] = await sql`
      SELECT share_details_visible_to_all FROM budgets WHERE id = ${budgetId}::uuid
    `;

    const shareDetailsVisibleToAll = budget?.share_details_visible_to_all || false;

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
      const [userShare] = await sql`
        SELECT
          bs.*,
          u.email as user_email,
          u.display_name as user_name,
          shared_by.email as shared_by_email,
          shared_by.display_name as shared_by_name
        FROM budget_shares bs
        LEFT JOIN users u ON u.id = bs.shared_with_user_id
        LEFT JOIN users shared_by ON shared_by.id = bs.shared_by_user_id
        WHERE bs.budget_id = ${budgetId}::uuid
          AND bs.shared_with_user_id = ${pgUserId}::uuid
      `;

      return c.json(userShare ? [userShare] : []);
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
    const bodyData = await c.req.json();
    const validation = UpdateSharePermissionRequestSchema.safeParse(bodyData);

    if (!validation.success) {
      return c.json({
        error: 'Invalid request data',
        details: validation.error.issues.map(i => i.message).join(', ')
      }, 400);
    }

    const body = validation.data;

    // Look up the shared user's PostgreSQL ID from their Firebase UID
    // First try firebase_uid, then try id (in case it's already a PostgreSQL ID)
    const [sharedPgUser] = await sql`
      SELECT id FROM users
      WHERE firebase_uid = ${shareUserFirebaseUid}
         OR id::text = ${shareUserFirebaseUid}
    `;

    const budgetRepository = createBudgetRepository(options);

    if (!sharedPgUser) {
      // User might not exist yet - try to find by email in budget_shares
      const [shareByEmail] = await sql`
        SELECT shared_with_email FROM budget_shares
        WHERE budget_id = ${budgetId}::uuid
          AND (shared_with_user_id::text = ${shareUserFirebaseUid}
               OR shared_with_email IN (
                 SELECT email FROM users WHERE firebase_uid = ${shareUserFirebaseUid}
               ))
      `;

      if (!shareByEmail) {
        return c.json({ error: 'Share not found' }, 404);
      }

      // Create/ensure the user exists
      const sharedUser = await ensurePostgresUser(shareUserFirebaseUid, shareByEmail.shared_with_email, options);

      const updated = await budgetRepository.updateSharePermission(
        budgetId,
        sharedUser.id,
        body.permission
      );

      if (!updated) {
        return c.json({ error: 'Failed to update share permission' }, 500);
      }

      return c.json({
        success: true,
        share: updated
      });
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
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    // Look up the shared user's PostgreSQL ID from their Firebase UID
    const [sharedPgUser] = await sql`
      SELECT id FROM users
      WHERE firebase_uid = ${shareUserFirebaseUid}
         OR id::text = ${shareUserFirebaseUid}
    `;

    if (!sharedPgUser) {
      return c.json({ error: 'Shared user not found' }, 404);
    }

    const budgetRepository = createBudgetRepository(options);
    const deleted = await budgetRepository.revokeShare(budgetId, sharedPgUser.id);

    if (!deleted) {
      return c.json({ error: 'Share not found' }, 404);
    }

    return c.json({
      success: true,
      message: 'Share revoked successfully'
    });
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
