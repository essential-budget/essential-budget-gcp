import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import admin from 'firebase-admin';
import { sql } from '../db/config';
import { createBudgetRepository, createUserRepository } from '../repositories';
import { ShareBudgetRequestSchema, UpdateSharePermissionRequestSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

// Middleware helper to get or create PostgreSQL user from Firebase auth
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
budgetSharingRoutes.post('/:id/share', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user owns the budget or has admin permission
    const canShare = await budgetRepository.canAccess(pgUser.id, budgetId, 'admin');
    if (!canShare) {
      return c.json({ error: 'Only budget owners or admins can share' }, 403);
    }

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

    const share = await budgetRepository.shareBudgetWithUser(
      budgetId,
      pgUser.id,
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
budgetSharingRoutes.get('/:id/shares', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to the budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    const shares = await budgetRepository.getBudgetShares(budgetId);
    return c.json(shares);
  } catch (error) {
    console.error('Error fetching budget shares:', error);
    return c.json({
      error: 'Failed to fetch budget shares',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// PATCH /api/budgets/:id/share/:shareUserId - Update share permission
budgetSharingRoutes.patch('/:id/share/:shareUserId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owner can update permissions
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can update share permissions' }, 403);
    }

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
budgetSharingRoutes.delete('/:id/share/:shareUserId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owner can revoke shares
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can revoke shares' }, 403);
    }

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
