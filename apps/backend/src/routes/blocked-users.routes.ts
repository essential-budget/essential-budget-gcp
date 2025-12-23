import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { createBudgetRepository } from '../repositories';
import { createNotificationRepository } from '../repositories/notification.repository';
import { BlockUserRequestSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { validateRequestBody } from '../utils/validation-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

/**
 * Blocked Users Routes
 *
 * Endpoints for managing blocked users.
 * Blocked users cannot send budget invites to the user who blocked them.
 */
const blockedUsersRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
blockedUsersRoutes.use('*', authMiddleware);

/**
 * GET /api/blocked-users
 * Get all users blocked by the current user
 */
blockedUsersRoutes.get('/', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const blockedUserRepo = createBlockedUserRepository(options);

    const blockedUsers = await blockedUserRepo.findByUserId(pgUser.id);

    return c.json({ blockedUsers });
  } catch (error) {
    console.error('Error fetching blocked users:', error);
    return c.json({ error: 'Failed to fetch blocked users' }, 500);
  }
});

/**
 * POST /api/blocked-users
 * Block a user
 */
blockedUsersRoutes.post('/', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, BlockUserRequestSchema);
    if (!body) return;

    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);

    // Cannot block yourself
    if (body.blockedUserId === pgUser.id) {
      return c.json({ error: 'Cannot block yourself' }, 400);
    }

    const blockedUserRepo = createBlockedUserRepository(options);

    // Check if already blocked
    const alreadyBlocked = await blockedUserRepo.blockExists(
      pgUser.id,
      body.blockedUserId,
    );

    if (alreadyBlocked) {
      return c.json({ error: 'User is already blocked' }, 400);
    }

    const blockedUser = await blockedUserRepo.block(
      pgUser.id,
      body.blockedUserId,
      body.reason,
    );

    return c.json(
      {
        success: true,
        blockedUser,
      },
      201,
    );
  } catch (error) {
    console.error('Error blocking user:', error);
    return c.json(
      {
        error: 'Failed to block user',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * DELETE /api/blocked-users/:blockedUserId
 * Unblock a user
 * When unblocking, sends notifications for any pending budget invites from that user
 */
blockedUsersRoutes.delete('/:blockedUserId', async (c) => {
  const user = c.get('user');
  const unblockedUserId = c.req.param('blockedUserId');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const blockedUserRepo = createBlockedUserRepository(options);

    const removed = await blockedUserRepo.unblock(pgUser.id, unblockedUserId);

    if (!removed) {
      return c.json({ error: 'Block not found' }, 404);
    }

    // Check for pending invites from the unblocked user and send notifications
    const budgetRepo = createBudgetRepository(options);
    const pendingInvites = await budgetRepo.getPendingInvitesFromUser(
      pgUser.id,
      unblockedUserId,
    );

    if (pendingInvites.length > 0) {
      const notificationRepo = createNotificationRepository(options);

      for (const invite of pendingInvites) {
        // Check if notification already exists (shouldn't, but be safe)
        const hasPending = await notificationRepo.hasPendingBudgetInvite(
          pgUser.id,
          invite.budgetId,
        );
        if (!hasPending) {
          // Create notification for this pending invite
          await notificationRepo.create(
            pgUser.id,
            'budget_invite',
            {
              inviteId: invite.inviteId,
              budgetId: invite.budgetId,
              budgetName: invite.budgetName,
              inviterUserId: invite.inviterUserId,
              inviterUsername: invite.inviterUsername,
              permission: invite.permission,
            },
            user.uid, // Firebase UID for SSE
          );
        }
      }

      console.log(
        `[Unblock] Created ${pendingInvites.length} notifications for pending invites from user ${unblockedUserId}`,
      );
    }

    return c.json({
      success: true,
      message: 'User unblocked successfully',
      pendingInvitesNotified: pendingInvites.length,
    });
  } catch (error) {
    console.error('Error unblocking user:', error);
    return c.json(
      {
        error: 'Failed to unblock user',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default blockedUsersRoutes;
