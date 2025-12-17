import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createBudgetRepository } from '../repositories';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { RespondToInviteRequestSchema } from '@my-eb-app/shared/schemas';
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
 * Budget Invite Routes
 *
 * Endpoints for managing budget invitations.
 * Users can view pending invites and accept/decline them.
 */
const budgetInviteRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
budgetInviteRoutes.use('*', authMiddleware);

/**
 * GET /api/invites
 * Get all pending budget invites for the current user
 */
budgetInviteRoutes.get('/', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const budgetRepo = createBudgetRepository(options);

    // Get pending invites (accepted_at IS NULL AND rejected_at IS NULL)
    const invites = await budgetRepo.getPendingInvites(pgUser.id);

    return c.json({ invites });
  } catch (error) {
    console.error('Error fetching pending invites:', error);
    return c.json(
      { error: 'Failed to fetch pending invites' },
      500
    );
  }
});

/**
 * POST /api/invites/:inviteId/respond
 * Accept or decline a budget invite
 * Optionally block the inviter when declining
 */
budgetInviteRoutes.post('/:inviteId/respond', async (c) => {
  const user = c.get('user');
  const inviteId = c.req.param('inviteId');
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, RespondToInviteRequestSchema);
    if (!body) return;

    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const budgetRepo = createBudgetRepository(options);
    const notificationRepo = createNotificationRepository(options);
    const blockedUserRepo = createBlockedUserRepository(options);

    // Get the invite to verify ownership and get inviter info
    const invite = await budgetRepo.getInviteById(inviteId, pgUser.id);

    if (!invite) {
      return c.json(
        { error: 'Invite not found or already responded to' },
        404
      );
    }

    if (body.action === 'accept') {
      // Accept the invite
      await budgetRepo.acceptInvite(inviteId, pgUser.id);

      // Mark the notification as actioned if notificationId was provided
      if (body.notificationId) {
        await notificationRepo.markAsActioned(pgUser.id, body.notificationId);
      }

      return c.json({
        success: true,
        action: 'accept',
        budgetId: invite.budgetId,
        message: 'Invite accepted successfully',
      });
    } else {
      // Decline the invite
      await budgetRepo.declineInvite(inviteId, pgUser.id);

      // Mark the notification as actioned if notificationId was provided
      if (body.notificationId) {
        await notificationRepo.markAsActioned(pgUser.id, body.notificationId);
      }

      // Block the inviter if requested
      if (body.blockUser && invite.inviterUserId) {
        await blockedUserRepo.block(
          pgUser.id,
          invite.inviterUserId,
          'declined_invite'
        );
      }

      return c.json({
        success: true,
        action: 'decline',
        message: body.blockUser
          ? 'Invite declined and user blocked'
          : 'Invite declined',
      });
    }
  } catch (error) {
    console.error('Error responding to invite:', error);
    return c.json(
      {
        error: 'Failed to respond to invite',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500
    );
  }
});

export default budgetInviteRoutes;
