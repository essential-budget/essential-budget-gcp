import { Hono } from 'hono';
import type { Context } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import admin from 'firebase-admin';
import { createBudgetRepository, createUserRepository } from '../repositories';
import { createBlockedUserRepository } from '../repositories/blocked-user.repository';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createBudgetAccessAuditRepository } from '../repositories/budget-access-audit.repository';
import {
  ACCESS_TYPE,
  ShareBudgetRequestSchema,
  UpdateSharePermissionRequestSchema,
} from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireBudgetAccess } from '../utils/access-control';
import { requireAuth } from '../middleware/auth';
import {
  validateBudgetIdParam,
  validateRequestBody,
} from '../utils/validation-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { isSharingError } from '../errors/sharing.errors';
import {
  validateOwnerPermission,
  validateCanModifyShare,
  validateCanRemoveShare,
} from '../security/sharing.security';
import { getAssignableMembersHandler } from './assignable-members.handler';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  budgetId: string;
  correlationId?: string;
  startTime?: number;
}

/**
 * Budget Sharing Routes
 *
 * All routes for sharing budgets with other users,
 * including permission management and revocation.
 */
export const budgetSharingRoutes = new Hono<{ Variables: UserContext }>();

// Rate limiting constants for share operations
const SHARE_RATE_LIMITS = {
  MAX_INVITES_PER_BUDGET_PER_HOUR: 10,
  WINDOW_MINUTES: 60,
};

/**
 * Check if user has premium subscription
 * Returns 403 response if not premium, null if premium
 */
async function requirePremiumForSharing(
  c: Context,
  pgUserId: string,
): Promise<Response | null> {
  const options = getRepositoryOptions(c);
  const subscriptionService = createSubscriptionService(options);
  const subscription = await subscriptionService.getUserSubscription(pgUserId);
  const isPremium = subscription.tier === 'premium';

  if (!isPremium) {
    return c.json(
      {
        error: 'Premium subscription required',
        details: 'Budget sharing requires a premium subscription',
        code: 'PREMIUM_REQUIRED',
      },
      403,
    );
  }

  return null;
}

/**
 * Check if budget is private (not public)
 * Public budgets cannot have direct shares - returns 403 if public
 * Legal requirement: public budgets are accessible to anyone with the link (read-only)
 */
async function requirePrivateBudgetForSharing(
  c: Context,
  budgetId: string,
): Promise<Response | null> {
  const options = getRepositoryOptions(c);
  const budgetRepository = createBudgetRepository(options);
  const budget = await budgetRepository.findById(budgetId);

  if (budget?.acc === ACCESS_TYPE.PUBLIC) {
    return c.json(
      {
        error: 'Cannot modify shares on public budget',
        details:
          'Public budgets cannot have direct shares. Make the budget private first to share with specific users.',
        code: 'PUBLIC_BUDGET_NO_SHARING',
      },
      403,
    );
  }

  return null;
}

// POST /api/budgets/:id/share - Share a budget with another user
budgetSharingRoutes.post(
  '/:id/share',
  requireBudgetAccess('owner'),
  async (c) => {
    const user = c.get('user');
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    // Premium check - sharing requires premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    // Legal requirement: public budgets cannot have direct shares
    const publicError = await requirePrivateBudgetForSharing(c, budgetId);
    if (publicError) return publicError;

    const options = getRepositoryOptions(c);

    try {
      // Validate request body with Zod
      const body = await validateRequestBody(c, ShareBudgetRequestSchema);
      if (!body) return; // Response already sent by helper

      // Cannot share with yourself
      if (body.email.toLowerCase() === user.email?.toLowerCase()) {
        return c.json({ error: 'Cannot share budget with yourself' }, 400);
      }

      const budgetRepository = createBudgetRepository(options);

      // Rule 1: Plaid budgets can only have one owner
      if (body.permission === 'owner') {
        const budget = await budgetRepository.findById(budgetId, pgUserId);
        if (budget?.plaid) {
          return c.json(
            {
              error: 'Cannot invite owners to Plaid budgets',
              details:
                'Budgets containing bank data from Plaid can only have one owner to ensure data access can be revoked. You may invite editors or viewers instead.',
              code: 'PLAID_SINGLE_OWNER_RESTRICTION',
            },
            400,
          );
        }
      }

      // Rate limiting: check recent share invitations for this budget
      const recentInviteCount = await budgetRepository.countRecentShareInvites(
        pgUserId,
        budgetId,
        SHARE_RATE_LIMITS.WINDOW_MINUTES,
      );

      if (
        recentInviteCount >= SHARE_RATE_LIMITS.MAX_INVITES_PER_BUDGET_PER_HOUR
      ) {
        return c.json(
          {
            error: 'Rate limit exceeded',
            details: `Maximum ${SHARE_RATE_LIMITS.MAX_INVITES_PER_BUDGET_PER_HOUR} invitations per budget per hour`,
          },
          429,
        );
      }

      // Check if the user we're sharing with exists
      // First check PostgreSQL (faster, works in dev mode), then fall back to Firebase Auth
      let sharedWithUserId: string | null = null;
      let sharedWithFirebaseUid: string | null = null;
      let isBlockedByRecipient = false;

      const userRepository = createUserRepository(options);
      const blockedUserRepo = createBlockedUserRepository(options);

      // Try to find user in PostgreSQL first (works in dev mode without Firebase)
      const existingPgUser = await userRepository.findByEmail(body.email);

      if (existingPgUser) {
        // User exists in our database
        sharedWithUserId = existingPgUser.id;
        sharedWithFirebaseUid = existingPgUser.firebase_uid;
        console.log(
          `User ${body.email} found in PostgreSQL, firebase_uid: ${sharedWithFirebaseUid}`,
        );

        // Check if target user has blocked the current user
        // We still create the share (for privacy), but skip the notification
        isBlockedByRecipient = await blockedUserRepo.isBlocked(
          pgUserId,
          existingPgUser.id,
        );
        if (isBlockedByRecipient) {
          console.log(
            `[Share] User ${existingPgUser.id} has blocked ${pgUserId} - will create share but skip notification`,
          );
        }
      } else {
        // User not in PostgreSQL - try Firebase Auth (for users who haven't logged in yet but exist in Firebase)
        try {
          const firebaseUser = await admin.auth().getUserByEmail(body.email);
          if (firebaseUser) {
            // Store Firebase UID for SSE notification routing
            sharedWithFirebaseUid = firebaseUser.uid;

            // Ensure PostgreSQL user exists for this Firebase user
            const sharedPgUser = await ensurePostgresUser(
              firebaseUser.uid,
              firebaseUser.email || body.email,
              options,
            );
            sharedWithUserId = sharedPgUser.id;
            console.log(
              `User ${body.email} found in Firebase, created PostgreSQL record`,
            );

            // Check if target user has blocked the current user
            isBlockedByRecipient = await blockedUserRepo.isBlocked(
              pgUserId,
              sharedPgUser.id,
            );
            if (isBlockedByRecipient) {
              console.log(
                `[Share] User ${sharedPgUser.id} has blocked ${pgUserId} - will create share but skip notification`,
              );
            }
          }
        } catch {
          // User doesn't exist in Firebase yet, that's okay
          // They'll be invited and can accept later
          console.log(
            `User ${body.email} not found in Firebase or PostgreSQL, will create invitation`,
          );
        }
      }

      // Validate owner permission - target user must be premium (if they exist)
      if (sharedWithUserId) {
        await validateOwnerPermission(
          sharedWithUserId,
          body.permission,
          options,
        );
      }

      // budgetRepository already created above for rate limiting
      const share = await budgetRepository.shareBudgetWithUser(
        budgetId,
        pgUserId,
        body.email,
        sharedWithUserId,
        body.permission,
      );

      // Log audit event for the invitation
      if (share?.id && sharedWithUserId) {
        const auditRepo = createBudgetAccessAuditRepository(options);
        await auditRepo.logEvent({
          budgetId,
          affectedUserId: sharedWithUserId,
          actorUserId: pgUserId,
          eventType: 'invited',
          permissionLevel: body.permission,
          details: {
            email: body.email,
            shareId: share.id,
          },
        });
      }

      // Create notification for the recipient if they exist
      console.log('[Share] Notification check:', {
        sharedWithUserId,
        shareId: share?.id,
        sharedWithFirebaseUid,
        willCreateNotification: !!(sharedWithUserId && share?.id),
      });

      // Create notification only if:
      // 1. User exists (sharedWithUserId)
      // 2. Share was created (share?.id)
      // 3. User has NOT blocked the inviter (privacy: blocked users don't see notifications)
      if (sharedWithUserId && share?.id && !isBlockedByRecipient) {
        const notificationRepo = createNotificationRepository(options);

        // Check for existing pending notification to prevent duplicates
        const hasPending = await notificationRepo.hasPendingBudgetInvite(
          sharedWithUserId,
          budgetId,
        );

        if (hasPending) {
          console.log(
            '[Share] Skipping notification - pending invite already exists for this budget',
          );
        } else {
          // userRepository already created above
          const [budget, inviterUsername] = await Promise.all([
            budgetRepository.findById(budgetId, pgUserId),
            userRepository.getUsername(pgUserId),
          ]);

          console.log('[Share] Creating notification:', {
            recipientPgUserId: sharedWithUserId,
            recipientFirebaseUid: sharedWithFirebaseUid,
            budgetName: budget?.nm,
            inviterUsername,
          });

          // Pass Firebase UID for SSE real-time notification delivery
          const notification = await notificationRepo.create(
            sharedWithUserId,
            'budget_invite',
            {
              inviteId: share.id, // budget_access record ID for responding to invite
              budgetId,
              budgetName: budget?.nm || 'Unknown Budget',
              inviterUserId: pgUserId,
              inviterUsername: inviterUsername || user.email || 'Someone',
              permission: body.permission,
            },
            sharedWithFirebaseUid ?? undefined,
          );

          console.log('[Share] Notification created:', {
            notificationId: notification.id,
            type: notification.type,
          });
        }
      } else if (isBlockedByRecipient) {
        console.log(
          '[Share] Skipping notification - recipient has blocked inviter (privacy)',
        );
      } else {
        console.log(
          '[Share] Skipping notification - user not found or share failed',
        );
      }

      return c.json(
        {
          success: true,
          share,
        },
        201,
      );
    } catch (error) {
      console.error('Error sharing budget:', error);

      // Handle typed sharing errors (e.g., NonPremiumOwnerError)
      if (isSharingError(error)) {
        return c.json(
          { error: error.message, code: error.code },
          error.statusCode as 400 | 403,
        );
      }

      // Handle share limit error with specific status code
      if (
        error instanceof Error &&
        error.message.includes('Budget sharing limit reached')
      ) {
        return c.json(
          {
            error: 'Budget sharing limit reached',
            details: error.message,
          },
          400,
        );
      }

      return c.json(
        {
          error: 'Failed to share budget',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// GET /api/budgets/:id/shares - Get all shares for a budget
// Owners can always see, non-owners can see if shareDetailsVisibleToAll is enabled
budgetSharingRoutes.get('/:id/shares', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);

    // Check user's permission level
    const userPermission = await budgetRepository.getUserPermission(
      pgUserId,
      budgetId,
    );

    // Owners always see full list
    if (userPermission === 'owner') {
      const shares = await budgetRepository.getBudgetShares(budgetId);
      return c.json(shares);
    }

    // For non-owners, check visibility setting
    const budgetSettings =
      await budgetRepository.getBudgetVisibilitySettings(budgetId);

    if (!budgetSettings) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Non-owners can only see shares if visibility is enabled
    if (!budgetSettings.shareDetailsVisibleToAll) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Return full list with marker for current user
    const shares = await budgetRepository.getBudgetShares(budgetId);
    const sharesWithMarker = shares.map((share) => ({
      ...share,
      is_current_user: share.shared_with_user_id === pgUserId,
    }));

    return c.json(sharesWithMarker);
  } catch (error) {
    console.error('Error fetching budget shares:', error);
    return c.json(
      {
        error: 'Failed to fetch budget shares',
        details: 'An internal error occurred',
      },
      500,
    );
  }
});

// GET /api/budgets/:id/assignable-members - roster a shopping-list item can be
// assigned to (plan slice 7.1b, D12 model C). EDIT-gated; the handler lives in
// its own small module (assignable-members.handler) so its wiring is unit-
// testable without importing this heavyweight file under bun's global
// mock.module. The repository query embeds the same atomic budget_access edit
// check as a second defence layer.
budgetSharingRoutes.get(
  '/:id/assignable-members',
  requireBudgetAccess('edit'),
  getAssignableMembersHandler,
);

// PATCH /api/budgets/:id/share/:shareUserId - Update share permission
budgetSharingRoutes.patch(
  '/:id/share/:shareUserId',
  requireBudgetAccess('owner'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    // Note: This parameter may be Firebase UID or PostgreSQL UUID depending on frontend
    const shareUserIdentifier = c.req.param('shareUserId');

    // Premium check - sharing requires premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    // Legal requirement: public budgets cannot have direct shares
    const publicError = await requirePrivateBudgetForSharing(c, budgetId);
    if (publicError) return publicError;

    const options = getRepositoryOptions(c);

    try {
      // Validate request body with Zod
      const body = await validateRequestBody(
        c,
        UpdateSharePermissionRequestSchema,
      );
      if (!body) return; // Response already sent by helper

      const userRepository = createUserRepository(options);
      const budgetRepository = createBudgetRepository(options);
      const notificationRepository = createNotificationRepository(options);

      // Look up the shared user - findByIdentifier handles both Firebase UID and PostgreSQL UUID
      const sharedPgUser =
        await userRepository.findByIdentifier(shareUserIdentifier);

      if (!sharedPgUser) {
        return c.json({ error: 'User not found' }, 404);
      }

      // Get the actual Firebase UID for SSE routing
      // The User object from v_users includes firebase_uid even though it's not in the TypeScript type
      const sharedUserFirebaseUid = (
        sharedPgUser as unknown as { firebase_uid: string }
      ).firebase_uid;

      // Get target user's current share (accepted or pending)
      const targetShare = await budgetRepository.getShare(
        budgetId,
        sharedPgUser.id,
      );

      if (!targetShare) {
        return c.json({ error: 'Share not found' }, 404);
      }

      const oldPermission = targetShare.permission;

      // Security checks - all rules enforced via centralized security module
      const securityCtx = { options, budgetId, actorUserId: pgUserId };

      // Check if actor can modify this share (owner protection, last owner rules)
      await validateCanModifyShare(
        securityCtx,
        sharedPgUser.id,
        targetShare.permission,
        body.permission,
      );

      // Check if target can receive owner permission (premium requirement)
      await validateOwnerPermission(sharedPgUser.id, body.permission, options);

      // Rule 1: Cannot promote to owner on Plaid budgets
      if (body.permission === 'owner' && targetShare.permission !== 'owner') {
        const budget = await budgetRepository.findById(budgetId, pgUserId);
        if (budget?.plaid) {
          return c.json(
            {
              error: 'Cannot promote to owner on Plaid budgets',
              details:
                'Budgets containing bank data from Plaid can only have one owner.',
              code: 'PLAID_SINGLE_OWNER_RESTRICTION',
            },
            400,
          );
        }
      }

      const updated = await budgetRepository.updateSharePermission(
        budgetId,
        sharedPgUser.id,
        body.permission,
        pgUserId, // Defense-in-depth: verify owner at repository level
      );

      if (!updated) {
        return c.json({ error: 'Share not found' }, 404);
      }

      // Log audit event for permission change
      const auditRepo = createBudgetAccessAuditRepository(options);
      const isPromotion =
        body.permission === 'owner' && oldPermission !== 'owner';
      const isDemotion =
        oldPermission === 'owner' && body.permission !== 'owner';

      await auditRepo.logEvent({
        budgetId,
        affectedUserId: sharedPgUser.id,
        actorUserId: pgUserId,
        eventType: isPromotion
          ? 'owner_promoted'
          : isDemotion
            ? 'owner_demoted'
            : 'permission_changed',
        permissionLevel: body.permission,
        previousPermissionLevel: oldPermission || undefined,
        details: {
          shareUserIdentifier,
        },
      });

      // Send notification to the user whose permission changed (if not self and not blocked)
      if (sharedPgUser.id !== pgUserId) {
        // Check if the user has blocked the actor - skip notification if blocked
        const blockedUserRepo = createBlockedUserRepository(options);
        const isBlockedByUser = await blockedUserRepo.isBlocked(
          pgUserId,
          sharedPgUser.id,
        );

        if (!isBlockedByUser) {
          const [budget, currentUser] = await Promise.all([
            budgetRepository.findById(budgetId, pgUserId),
            userRepository.findById(pgUserId),
          ]);

          if (budget && currentUser) {
            // Use actual Firebase UID for SSE routing (not the URL parameter which may be PostgreSQL UUID)
            await notificationRepository.create(
              sharedPgUser.id,
              'access_changed',
              {
                budgetId,
                budgetName: budget.nm,
                oldPermission: oldPermission || undefined,
                newPermission: body.permission,
                changedByUsername: currentUser.un || currentUser.eml,
              },
              sharedUserFirebaseUid,
            );
          }
        }
      }

      return c.json({
        success: true,
        share: updated,
      });
    } catch (error) {
      console.error('Error updating share permission:', error);

      // Handle typed sharing errors
      if (isSharingError(error)) {
        return c.json(
          { error: error.message, code: error.code },
          error.statusCode as 400 | 403,
        );
      }

      return c.json(
        {
          error: 'Failed to update share permission',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// DELETE /api/budgets/:id/share/:shareUserId - Revoke share
budgetSharingRoutes.delete(
  '/:id/share/:shareUserId',
  requireBudgetAccess('owner'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');
    const shareUserIdentifier = c.req.param('shareUserId');

    // Premium check - sharing requires premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    const options = getRepositoryOptions(c);

    try {
      const userRepository = createUserRepository(options);
      const budgetRepository = createBudgetRepository(options);
      const notificationRepository = createNotificationRepository(options);

      // Get budget name and current user info for notification (before deletion)
      const [budget, currentUser] = await Promise.all([
        budgetRepository.findById(budgetId, pgUserId),
        userRepository.findById(pgUserId),
      ]);

      // Try to find user by Firebase UID or PostgreSQL ID
      const sharedPgUser =
        await userRepository.findByIdentifier(shareUserIdentifier);

      if (sharedPgUser) {
        // Check for accepted share first (for security validation)
        const targetShare = await budgetRepository.getAcceptedShare(
          budgetId,
          sharedPgUser.id,
        );

        // Rule 5: Plaid budget owners cannot leave
        const isRemovingSelf = sharedPgUser.id === pgUserId;
        if (isRemovingSelf && targetShare?.permission === 'owner') {
          if (budget?.plaid) {
            return c.json(
              {
                error: 'Cannot leave Plaid budget',
                details:
                  'As the owner of a budget with bank data, you cannot leave. You must delete the budget to remove your bank connection.',
                code: 'PLAID_OWNER_CANNOT_LEAVE',
              },
              400,
            );
          }
        }

        // For accepted shares, apply security checks
        // (Owners can't remove other owners, last owner can't leave)
        if (targetShare) {
          const securityCtx = { options, budgetId, actorUserId: pgUserId };
          await validateCanRemoveShare(
            securityCtx,
            sharedPgUser.id,
            targetShare.permission,
          );
        }
        // For pending invites (no targetShare), no security checks needed
        // Owner can always cancel their own invitations

        // Delete by user ID (works for both accepted shares and pending invites)
        const deleted = await budgetRepository.revokeShare(
          budgetId,
          sharedPgUser.id,
          pgUserId,
        );

        if (!deleted) {
          return c.json({ error: 'Share not found' }, 404);
        }

        // Log audit event - differentiate between removing accepted share vs canceling pending invite
        const auditRepo = createBudgetAccessAuditRepository(options);
        await auditRepo.logEvent({
          budgetId,
          affectedUserId: sharedPgUser.id,
          actorUserId: pgUserId,
          eventType: targetShare ? 'removed' : 'revoked',
          details: {
            shareUserIdentifier,
            budgetName: budget?.nm,
            wasPending: !targetShare,
          },
        });

        // Clean up any pending invite notifications (prevents blocking future re-invites)
        console.log(
          `[Revoke] Marking budget_invite notification as actioned for user ${sharedPgUser.id}, budget ${budgetId}`,
        );
        await notificationRepository.markBudgetInviteAsActioned(
          sharedPgUser.id,
          budgetId,
        );

        // Send notification only for accepted shares (not pending invites)
        // Users who never accepted don't need "access revoked" notification
        if (
          targetShare &&
          sharedPgUser.id !== pgUserId &&
          budget &&
          currentUser
        ) {
          // Check if the removed user has blocked the actor - skip notification if blocked
          const blockedUserRepo = createBlockedUserRepository(options);
          const isBlockedByRemovedUser = await blockedUserRepo.isBlocked(
            pgUserId,
            sharedPgUser.id,
          );

          if (isBlockedByRemovedUser) {
            console.log(
              `[Revoke] Skipping access_revoked notification - user ${sharedPgUser.id} has blocked ${pgUserId}`,
            );
          } else {
            // Get the Firebase UID for SSE routing
            const sharedUserFirebaseUid = await userRepository.getFirebaseUid(
              sharedPgUser.id,
            );
            if (sharedUserFirebaseUid) {
              await notificationRepository.create(
                sharedPgUser.id,
                'access_revoked',
                {
                  budgetId,
                  budgetName: budget.nm,
                  revokedByUsername: currentUser.un || currentUser.eml,
                },
                sharedUserFirebaseUid,
              );
            }
          }
        }

        return c.json({
          success: true,
          message: targetShare
            ? 'Share revoked successfully'
            : 'Invitation cancelled successfully',
        });
      } else {
        // No user found - try deleting by email (for pending shares)
        // The shareUserIdentifier might be an email address
        const deleted = await budgetRepository.revokeShareByEmail(
          budgetId,
          shareUserIdentifier,
          pgUserId,
        );

        if (!deleted) {
          return c.json({ error: 'Share not found' }, 404);
        }

        // Note: For pending invitations (no user_id yet), we can't send notifications
        // because there's no user account to notify.

        return c.json({
          success: true,
          message: 'Invitation cancelled successfully',
        });
      }
    } catch (error) {
      console.error('Error revoking share:', error);

      // Handle typed sharing errors
      if (isSharingError(error)) {
        return c.json(
          { error: error.message, code: error.code },
          error.statusCode as 400 | 403,
        );
      }

      return c.json(
        {
          error: 'Failed to revoke share',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// GET /api/budgets/:id/permission - Get current user's permission for this budget
budgetSharingRoutes.get('/:id/permission', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const permission = await budgetRepository.getUserPermission(
      pgUserId,
      budgetId,
    );

    return c.json({ permission });
  } catch (error) {
    console.error('Error fetching user permission:', error);
    return c.json(
      {
        error: 'Failed to fetch permission',
        details: 'An internal error occurred',
      },
      500,
    );
  }
});

// POST /api/budgets/:id/make-public - Make a budget public (deletes all shares)
budgetSharingRoutes.post(
  '/:id/make-public',
  requireBudgetAccess('owner'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    // Premium check - public budgets require premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    const options = getRepositoryOptions(c);

    try {
      const budgetRepository = createBudgetRepository(options);
      const result = await budgetRepository.makeBudgetPublic(
        pgUserId,
        budgetId,
      );

      return c.json({
        success: true,
        message: 'Budget is now public',
        deletedShareCount: result.deletedShareCount,
      });
    } catch (error) {
      console.error('Error making budget public:', error);

      // Handle specific error cases
      if (error instanceof Error) {
        if (error.message.includes('already public')) {
          return c.json(
            {
              error: 'Budget is already public',
              details: error.message,
            },
            400,
          );
        }
        if (
          error.message.includes('Only the budget owner') ||
          error.message.includes('Only budget owners')
        ) {
          return c.json(
            {
              error: 'Only the budget owner can make it public',
              details: error.message,
            },
            403,
          );
        }
        // Legal compliance: Plaid data restriction
        if (
          error.message.includes('Plaid') ||
          error.message.includes('plaid')
        ) {
          return c.json(
            {
              error: error.message,
              code: 'PLAID_DATA_RESTRICTION',
            },
            400,
          );
        }
        // Legal compliance: Shared budgets cannot be made public
        if (error.message.includes('Shared budgets cannot be made public')) {
          return c.json(
            {
              error: error.message,
              code: 'SHARED_BUDGET_RESTRICTION',
            },
            400,
          );
        }
      }

      return c.json(
        {
          error: 'Failed to make budget public',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// POST /api/budgets/:id/make-private - Make a budget private
budgetSharingRoutes.post(
  '/:id/make-private',
  requireBudgetAccess('owner'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    // Premium check - access level changes require premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    const options = getRepositoryOptions(c);

    try {
      const budgetRepository = createBudgetRepository(options);
      await budgetRepository.makeBudgetPrivate(pgUserId, budgetId);

      return c.json({
        success: true,
        message: 'Budget is now private',
      });
    } catch (error) {
      console.error('Error making budget private:', error);

      // Handle specific error cases
      if (error instanceof Error) {
        if (error.message.includes('Only budget owners')) {
          return c.json(
            {
              error: 'Only the budget owner can change access level',
              details: error.message,
            },
            403,
          );
        }
      }

      return c.json(
        {
          error: 'Failed to make budget private',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// POST /api/budgets/:id/make-shared - Make a budget shared (enable direct user sharing)
budgetSharingRoutes.post(
  '/:id/make-shared',
  requireBudgetAccess('owner'),
  async (c) => {
    const budgetId = c.get('budgetId');
    const pgUserId = c.get('pgUserId');

    // Premium check - sharing requires premium subscription
    const premiumError = await requirePremiumForSharing(c, pgUserId);
    if (premiumError) return premiumError;

    const options = getRepositoryOptions(c);

    try {
      const budgetRepository = createBudgetRepository(options);
      await budgetRepository.makeBudgetShared(pgUserId, budgetId);

      return c.json({
        success: true,
        message: 'Budget sharing is now enabled',
      });
    } catch (error) {
      console.error('Error enabling budget sharing:', error);

      // Handle specific error cases
      if (error instanceof Error) {
        if (error.message.includes('Only budget owners')) {
          return c.json(
            {
              error: 'Only the budget owner can change access level',
              details: error.message,
            },
            403,
          );
        }
      }

      return c.json(
        {
          error: 'Failed to enable budget sharing',
          details: 'An internal error occurred',
        },
        500,
      );
    }
  },
);

// GET /api/budgets/:id/public - Get public budget details (no auth required, but optional auth for ownership check)
budgetSharingRoutes.get('/:id/public', async (c) => {
  // Validate budget ID parameter
  const budgetId = validateBudgetIdParam(c);
  if (!budgetId) return; // Response already sent by helper

  const options = getRepositoryOptions(c);

  // Optional: get current user ID if authenticated (for ownership check)
  // pgUserId is set by verifyAuth middleware, which runs on all routes
  const currentUserId = c.get('pgUserId') as string | undefined;

  try {
    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.getPublicBudgetDetails(
      budgetId,
      currentUserId,
    );

    if (!budget) {
      return c.json(
        {
          error: 'Public budget not found',
          details: 'This budget either does not exist or is not public',
        },
        404,
      );
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching public budget:', error);
    return c.json(
      {
        error: 'Failed to fetch public budget',
        details: 'An internal error occurred',
      },
      500,
    );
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

    // Log audit event for adding public budget
    const auditRepo = createBudgetAccessAuditRepository(options);
    await auditRepo.logEvent({
      budgetId,
      affectedUserId: pgUserId,
      actorUserId: pgUserId,
      eventType: 'public_added',
      permissionLevel: 'view',
    });

    return c.json({
      success: true,
      message: 'Public budget added to your list',
      id: result.id,
    });
  } catch (error) {
    console.error('Error adding public budget:', error);

    // Handle specific error cases
    if (error instanceof Error) {
      if (error.message.includes('not found')) {
        return c.json(
          {
            error: 'Budget not found',
            details: error.message,
          },
          404,
        );
      }
      if (error.message.includes('not public')) {
        return c.json(
          {
            error: 'Budget is not public',
            details: error.message,
          },
          400,
        );
      }
      if (error.message.includes('cannot add their own')) {
        return c.json(
          {
            error: 'You cannot add your own budget',
            details: error.message,
          },
          400,
        );
      }
    }

    return c.json(
      {
        error: 'Failed to add public budget',
        details: 'An internal error occurred',
      },
      500,
    );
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
    const removed = await budgetRepository.removePublicBudget(
      pgUserId,
      budgetId,
    );

    if (!removed) {
      return c.json(
        {
          error: 'Public budget not in your list',
          details: 'You have not added this public budget to your list',
        },
        404,
      );
    }

    // Log audit event for removing public budget
    const auditRepo = createBudgetAccessAuditRepository(options);
    await auditRepo.logEvent({
      budgetId,
      affectedUserId: pgUserId,
      actorUserId: pgUserId,
      eventType: 'public_removed',
    });

    return c.json({
      success: true,
      message: 'Public budget removed from your list',
    });
  } catch (error) {
    console.error('Error removing public budget:', error);
    return c.json(
      {
        error: 'Failed to remove public budget',
        details: 'An internal error occurred',
      },
      500,
    );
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
    const hasAdded = await budgetRepository.hasAddedPublicBudget(
      pgUserId,
      budgetId,
    );

    return c.json({ hasAdded });
  } catch (error) {
    console.error('Error checking if user has added public budget:', error);
    return c.json(
      {
        error: 'Failed to check status',
        details: 'An internal error occurred',
      },
      500,
    );
  }
});

// POST /api/budgets/:id/leave - Leave a shared budget (for editors/viewers)
// Owners should use the sharing UI to remove themselves instead
budgetSharingRoutes.post('/:id/leave', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository = createBudgetRepository(options);
    const userRepository = createUserRepository(options);
    const notificationRepository = createNotificationRepository(options);

    // Check if user is owner - owners cannot leave, they must remove themselves via sharing UI
    const permission = await budgetRepository.getUserPermission(
      pgUserId,
      budgetId,
    );
    if (permission === 'owner') {
      return c.json(
        {
          error: 'Owners cannot leave',
          details:
            'As an owner, use the sharing settings to remove yourself or transfer ownership first.',
        },
        400,
      );
    }

    // Get budget name and user info for notification (before leaving)
    const [budget, leavingUser] = await Promise.all([
      budgetRepository.findById(budgetId, pgUserId),
      userRepository.findById(pgUserId),
    ]);

    // Revoke own access (self-removal)
    await budgetRepository.revokeShare(budgetId, pgUserId);

    // Log audit event for leaving
    const auditRepo = createBudgetAccessAuditRepository(options);
    await auditRepo.logEvent({
      budgetId,
      affectedUserId: pgUserId,
      actorUserId: pgUserId,
      eventType: 'left',
      previousPermissionLevel: permission || undefined,
      details: {
        budgetName: budget?.nm,
        username: leavingUser?.un || leavingUser?.eml,
      },
    });

    // Notify all owners that the user left
    const ownerIds = await budgetRepository.getOwnerIds(budgetId);
    for (const ownerId of ownerIds) {
      const ownerFirebaseUid = await userRepository.getFirebaseUid(ownerId);
      if (ownerFirebaseUid) {
        await notificationRepository.create(
          ownerId,
          'user_left',
          {
            budgetId,
            budgetName: budget?.nm || 'Unknown Budget',
            leftByUserId: pgUserId,
            leftByUsername: leavingUser?.un || leavingUser?.eml || 'Unknown',
          },
          ownerFirebaseUid,
        );
      }
    }

    return c.json({
      success: true,
      message: 'Successfully left the budget',
    });
  } catch (error) {
    console.error('Error leaving budget:', error);
    return c.json(
      {
        error: 'Failed to leave budget',
        details: 'An internal error occurred',
      },
      500,
    );
  }
});
