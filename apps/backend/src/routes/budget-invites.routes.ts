import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createBudgetRepository } from '../repositories';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { createBudgetAccessAuditRepository } from '../repositories/budget-access-audit.repository';
import {
  RespondToInviteRequestSchema,
  BulkRespondToInvitesRequestSchema,
} from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { validateRequestBody } from '../utils/validation-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';
import { isSharingError } from '../errors/sharing.errors';
import { validateOwnerPermission } from '../security/sharing.security';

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
    return c.json({ error: 'Failed to fetch pending invites' }, 500);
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
      // Invite not found (already responded or budget_access record deleted)
      // Still mark the notification as actioned to clear stale notifications
      if (body.notificationId) {
        await notificationRepo.markAsActioned(pgUser.id, body.notificationId);
      }
      return c.json({ error: 'Invite not found or already responded to' }, 404);
    }

    if (body.action === 'accept') {
      // Security check: verify user can receive owner permission if applicable
      await validateOwnerPermission(pgUser.id, invite.permission, options);

      // Accept the invite
      await budgetRepo.acceptInvite(inviteId, pgUser.id);

      // Log audit event for accepting invite
      const auditRepo = createBudgetAccessAuditRepository(options);
      await auditRepo.logEvent({
        budgetId: invite.budgetId,
        affectedUserId: pgUser.id,
        actorUserId: pgUser.id,
        eventType: 'accepted',
        permissionLevel: invite.permission,
        details: {
          inviteId,
          inviterUserId: invite.inviterUserId,
        },
      });

      // Mark the notification as actioned if notificationId was provided
      if (body.notificationId) {
        await notificationRepo.markAsActioned(
          pgUser.id,
          body.notificationId,
          'accepted',
        );
      }

      return c.json({
        success: true,
        action: 'accept',
        budgetId: invite.budgetId,
        message: 'Invite accepted successfully',
      });
    } else {
      // Decline the invite in both branches: setting rejected_at removes the
      // row from the inviter's share list (via the rejected_at IS NULL filter
      // in getBudgetShares) so it stops counting toward the 5-user sharing
      // cap. Privacy is preserved because plain Decline ALSO removes the row;
      // the inviter cannot distinguish "they declined" from "they blocked
      // me" by watching their share list.
      await budgetRepo.declineInvite(inviteId, pgUser.id);

      const auditRepo = createBudgetAccessAuditRepository(options);
      await auditRepo.logEvent({
        budgetId: invite.budgetId,
        affectedUserId: pgUser.id,
        actorUserId: pgUser.id,
        eventType: 'declined',
        permissionLevel: invite.permission,
        details: {
          inviteId,
          inviterUserId: invite.inviterUserId,
          blocked: body.blockUser === true,
        },
      });

      if (body.blockUser && invite.inviterUserId) {
        // Add the inviter to the recipient's block list. The block record
        // is what suppresses notifications on any future re-invite from the
        // same inviter (see budgets-sharing.routes.ts isBlockedByRecipient
        // check); declining the invite alone does not block re-invites.
        await blockedUserRepo.block(
          pgUser.id,
          invite.inviterUserId,
          'declined_invite',
        );
        if (body.notificationId) {
          await notificationRepo.markAsActioned(
            pgUser.id,
            body.notificationId,
            'declined_blocked',
          );
        }
      } else if (body.notificationId) {
        await notificationRepo.markAsActioned(
          pgUser.id,
          body.notificationId,
          'declined',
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
    // Re-throw HTTPException so Hono's error handler can return the proper response
    if (error instanceof HTTPException) {
      throw error;
    }
    // Handle sharing-related errors with proper status codes
    if (isSharingError(error)) {
      return c.json(
        { error: error.message, code: error.code },
        error.statusCode,
      );
    }
    console.error('Error responding to invite:', error);
    return c.json(
      {
        error: 'Failed to respond to invite',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * POST /api/invites/bulk-respond
 * Accept or decline multiple budget invites at once
 */
budgetInviteRoutes.post('/bulk-respond', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(
      c,
      BulkRespondToInvitesRequestSchema,
    );
    if (!body) return;

    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const budgetRepo = createBudgetRepository(options);
    const notificationRepo = createNotificationRepository(options);
    const auditRepo = createBudgetAccessAuditRepository(options);

    const results = {
      succeeded: 0,
      failed: 0,
      errors: [] as string[],
    };

    for (const item of body.invites) {
      try {
        // Get the invite to verify ownership
        const invite = await budgetRepo.getInviteById(item.inviteId, pgUser.id);

        if (!invite) {
          // Invite not found (already responded or budget_access record deleted)
          // Still mark the notification as actioned to clear stale notifications
          if (item.notificationId) {
            await notificationRepo.markAsActioned(
              pgUser.id,
              item.notificationId,
            );
          }
          results.failed++;
          results.errors.push(`Invite ${item.inviteId} not found`);
          continue;
        }

        if (body.action === 'accept') {
          // Security check: verify user can receive owner permission if applicable
          await validateOwnerPermission(pgUser.id, invite.permission, options);
          await budgetRepo.acceptInvite(item.inviteId, pgUser.id);
        } else {
          await budgetRepo.declineInvite(item.inviteId, pgUser.id);
        }

        // Log audit event
        await auditRepo.logEvent({
          budgetId: invite.budgetId,
          affectedUserId: pgUser.id,
          actorUserId: pgUser.id,
          eventType: body.action === 'accept' ? 'accepted' : 'declined',
          permissionLevel: invite.permission,
          details: {
            inviteId: item.inviteId,
            inviterUserId: invite.inviterUserId,
            bulk: true,
          },
        });

        // Mark the notification as actioned if notificationId was provided
        const responseAction =
          body.action === 'accept' ? 'accepted' : 'declined';
        if (item.notificationId) {
          await notificationRepo.markAsActioned(
            pgUser.id,
            item.notificationId,
            responseAction,
          );
        }

        results.succeeded++;
      } catch {
        results.failed++;
        results.errors.push(`Failed to ${body.action} invite ${item.inviteId}`);
      }
    }

    return c.json({
      success: true,
      action: body.action,
      ...results,
    });
  } catch (error) {
    // Re-throw HTTPException so Hono's error handler can return the proper response
    if (error instanceof HTTPException) {
      throw error;
    }
    // Handle sharing-related errors with proper status codes
    if (isSharingError(error)) {
      return c.json(
        { error: error.message, code: error.code },
        error.statusCode,
      );
    }
    console.error('Error bulk responding to invites:', error);
    return c.json(
      {
        error: 'Failed to bulk respond to invites',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default budgetInviteRoutes;
