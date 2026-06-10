/**
 * Budget Sharing Security Module
 *
 * Centralized enforcement of all business rules for budget sharing.
 * ALL routes that involve sharing MUST use this module to ensure
 * consistent security enforcement.
 *
 * RULES ENFORCED:
 * 1. Only premium users can share budgets
 * 2. Only premium users can be budget owners
 * 3. Owners cannot modify other owners (equal rights)
 * 4. Last owner cannot leave or demote themselves
 * 5. Public budgets cannot have direct shares
 *
 * DEFENSE-IN-DEPTH ARCHITECTURE:
 * This module provides early fail-fast validation at the route level.
 * However, actual enforcement happens at multiple layers:
 *
 * 1. Route level (this module): Early validation with user-friendly error messages.
 *    NOTE: These checks are vulnerable to TOCTOU race conditions.
 *
 * 2. Repository level: Atomic enforcement using FOR UPDATE locks.
 *    - updateSharePermission: Locks budget row before owner count check
 *    - shareBudgetWithUser: Locks budget row before share limit check
 *
 * 3. Database triggers: Final safety net
 *    - fn_prevent_owner_modification: Prevents removing other accepted owners
 *    - fn_delete_budget_when_last_owner_removed: Auto-deletes when last owner leaves
 *
 * The route-level checks catch most cases with clear error messages.
 * In rare race conditions, repository/database enforcement catches violations.
 */

import type { RepositoryOptions } from '../repositories/base.repository';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { createBudgetRepository } from '../repositories';
import {
  CannotModifyOwnerError,
  CannotRemoveOwnerError,
  LastOwnerDemotionError,
  LastOwnerLeaveError,
  NonPremiumOwnerError,
} from '../errors/sharing.errors';

// Re-export pure rule functions for use by other modules
// These are defined in a separate file to enable unit testing without database dependencies
export {
  requiresPremiumCheck,
  isAttemptingToModifyAnotherOwner,
  isSelfDemotion,
  isSelfRemovalAsOwner,
  isLastOwner,
  isAttemptingToRemoveAnotherOwner,
  type BudgetPermission,
} from './sharing-rules';

import {
  requiresPremiumCheck,
  isAttemptingToModifyAnotherOwner,
  isSelfDemotion,
  isSelfRemovalAsOwner,
  isLastOwner,
  isAttemptingToRemoveAnotherOwner,
  type BudgetPermission,
} from './sharing-rules';

export interface SharingSecurityContext {
  options: RepositoryOptions;
  budgetId: string;
  actorUserId: string; // The user performing the action
}

// ============================================================================
// ASYNC VALIDATION FUNCTIONS (Use Services)
// ============================================================================
// These functions combine pure rules with async service calls.

/**
 * Validate that a user can receive owner permission
 *
 * Rule: Only premium users can be budget owners.
 * Called when:
 * - Inviting someone with owner permission
 * - Promoting viewer/editor to owner
 * - Accepting an invite with owner permission
 *
 * @throws NonPremiumOwnerError if user is not premium
 */
export async function validateCanBeOwner(
  userId: string,
  options: RepositoryOptions,
): Promise<void> {
  const subscriptionService = createSubscriptionService(options);
  const subscription = await subscriptionService.getSubscriptionStatus(userId);

  if (!subscription.isPremium) {
    throw new NonPremiumOwnerError();
  }
}

/**
 * Validate owner permission assignment
 *
 * Convenience wrapper that only checks if permission is 'owner'
 */
export async function validateOwnerPermission(
  userId: string,
  permission: BudgetPermission,
  options: RepositoryOptions,
): Promise<void> {
  if (requiresPremiumCheck(permission)) {
    await validateCanBeOwner(userId, options);
  }
}

/**
 * Validate that an actor can modify a target user's share
 *
 * Rules:
 * - Owners cannot modify other owners (equal rights protection)
 * - Last owner cannot demote themselves
 *
 * @throws CannotModifyOwnerError if trying to modify another owner
 * @throws LastOwnerDemotionError if last owner tries to demote self
 */
export async function validateCanModifyShare(
  ctx: SharingSecurityContext,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
  newPermission: BudgetPermission,
): Promise<void> {
  // Rule: Owners cannot modify other owners
  if (
    isAttemptingToModifyAnotherOwner(
      ctx.actorUserId,
      targetUserId,
      targetCurrentPermission,
    )
  ) {
    throw new CannotModifyOwnerError();
  }

  // Rule: Last owner cannot demote themselves
  if (
    isSelfDemotion(
      ctx.actorUserId,
      targetUserId,
      targetCurrentPermission,
      newPermission,
    )
  ) {
    const budgetRepository = createBudgetRepository(ctx.options);
    const ownerCount = await budgetRepository.getOwnerCount(ctx.budgetId);
    if (isLastOwner(ownerCount)) {
      throw new LastOwnerDemotionError();
    }
  }
}

/**
 * Validate that an actor can remove a target user's share
 *
 * Rules:
 * - Owners cannot remove other owners (equal rights protection)
 * - Last owner cannot remove themselves
 *
 * @throws CannotRemoveOwnerError if trying to remove another owner
 * @throws LastOwnerLeaveError if last owner tries to leave
 */
export async function validateCanRemoveShare(
  ctx: SharingSecurityContext,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
): Promise<void> {
  // Rule: Owners cannot remove other owners
  if (
    isAttemptingToRemoveAnotherOwner(
      ctx.actorUserId,
      targetUserId,
      targetCurrentPermission,
    )
  ) {
    throw new CannotRemoveOwnerError();
  }

  // Rule: Last owner cannot leave
  if (
    isSelfRemovalAsOwner(ctx.actorUserId, targetUserId, targetCurrentPermission)
  ) {
    const budgetRepository = createBudgetRepository(ctx.options);
    const ownerCount = await budgetRepository.getOwnerCount(ctx.budgetId);
    if (isLastOwner(ownerCount)) {
      throw new LastOwnerLeaveError();
    }
  }
}
