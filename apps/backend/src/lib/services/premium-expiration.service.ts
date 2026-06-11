/**
 * Premium Expiration Service
 *
 * Handles the consequences of a user's premium subscription expiring.
 *
 * RULES:
 * 1. If an owner loses premium but other premium owners exist:
 *    - Demote the owner to editor
 *    - Send 'owner_demoted' notification to the demoted user
 *
 * 2. If an owner loses premium and NO other premium owners exist:
 *    - Revoke all non-owner shares (viewers, editors)
 *    - Send 'access_revoked' notifications to affected users
 *
 * A budget's shares are only valid if at least one owner is premium.
 */

import type { RepositoryOptions } from '../../repositories/base.repository';
import { createBudgetRepository } from '../../repositories';
import { createUserRepository } from '../../repositories/user.repository';
import { createSubscriptionService } from './subscription.service';
import { createNotificationRepository } from '../../repositories/notification.repository';
import type {
  AccessRevokedData,
  OwnerDemotedData,
} from '@my-eb-app/shared/schemas';

interface PremiumExpirationResult {
  budgetsProcessed: number;
  ownerDemotions: number;
  sharesRevoked: number;
  errors: string[];
}

/**
 * Handle premium expiration for a user
 *
 * This should be called when a subscription is canceled or expires.
 * It enforces the rule that budgets can only have active shares if
 * at least one owner is premium.
 */
export async function handlePremiumExpiration(
  userId: string,
  options: RepositoryOptions,
): Promise<PremiumExpirationResult> {
  const budgetRepo = createBudgetRepository(options);
  const userRepo = createUserRepository(options);
  const subscriptionService = createSubscriptionService(options);
  const notificationRepo = createNotificationRepository(options);

  // Get the user's Firebase UID for SSE notifications
  const userFirebaseUid = await userRepo.getFirebaseUid(userId);

  const result: PremiumExpirationResult = {
    budgetsProcessed: 0,
    ownerDemotions: 0,
    sharesRevoked: 0,
    errors: [],
  };

  try {
    // Get all budgets where this user is an owner
    const ownedBudgets = await budgetRepo.getBudgetsWhereUserIsOwner(userId);

    for (const budget of ownedBudgets) {
      result.budgetsProcessed++;

      try {
        // Check if any OTHER owner of this budget is premium
        const otherOwners = await budgetRepo.getOtherOwners(budget.id, userId);
        let hasPremiumOwner = false;

        for (const owner of otherOwners) {
          const subscription = await subscriptionService.getSubscriptionStatus(
            owner.userId,
          );
          if (subscription.isPremium) {
            hasPremiumOwner = true;
            break;
          }
        }

        if (hasPremiumOwner) {
          // Demote this user to editor
          await budgetRepo.demoteOwnerToEditor(budget.id, userId);
          result.ownerDemotions++;

          // Send notification to the demoted user
          const notificationData: OwnerDemotedData = {
            budgetId: budget.id,
            budgetName: budget.name,
            reason: 'premium_expired',
            newPermission: 'edit',
          };

          await notificationRepo.create(
            userId,
            'owner_demoted',
            { ...notificationData },
            userFirebaseUid ?? undefined,
          );

          console.log(
            `[Premium Expiration] Demoted user ${userId} to editor on budget ${budget.id} (other premium owners exist)`,
          );
        } else {
          // No premium owners remain - revoke all non-owner shares
          // userId is the remaining owner; used for the SSE fan-out to
          // remaining members inside revokeAllNonOwnerShares
          const revokedShares = await budgetRepo.revokeAllNonOwnerShares(
            budget.id,
            userId,
          );
          result.sharesRevoked += revokedShares.length;

          // Send notifications to affected users
          for (const share of revokedShares) {
            const notificationData: AccessRevokedData = {
              budgetId: budget.id,
              budgetName: budget.name,
              revokedByUsername: 'System (subscription expired)',
            };

            await notificationRepo.create(
              share.userId,
              'access_revoked',
              notificationData,
              share.firebaseUid ?? undefined,
            );
          }

          console.log(
            `[Premium Expiration] Revoked ${revokedShares.length} shares on budget ${budget.id} (no premium owners)`,
          );
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unknown error';
        result.errors.push(`Budget ${budget.id}: ${message}`);
        console.error(
          `[Premium Expiration] Error processing budget ${budget.id}:`,
          error,
        );
      }
    }

    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    result.errors.push(`Failed to get owned budgets: ${message}`);
    console.error('[Premium Expiration] Error getting owned budgets:', error);
    return result;
  }
}
