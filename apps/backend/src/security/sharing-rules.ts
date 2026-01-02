/**
 * Pure Security Rule Functions for Budget Sharing
 *
 * These functions contain the core security logic with NO external dependencies.
 * They are separated from sharing.security.ts to enable unit testing without
 * requiring database connections.
 *
 * SECURITY RULES ENCODED:
 * 1. Only 'owner' permission requires premium status
 * 2. Owners cannot modify other owners (equal rights)
 * 3. Owners cannot remove other owners (equal rights)
 * 4. Last owner cannot demote themselves
 * 5. Last owner cannot leave (remove themselves)
 */

import type { BudgetPermission } from '@my-eb-app/shared';

// Re-export for convenience - all permission types should use this
export type { BudgetPermission };

/**
 * Check if a permission change requires premium validation
 *
 * Rule: Only 'owner' permission requires premium status
 */
export function requiresPremiumCheck(permission: BudgetPermission): boolean {
  return permission === 'owner';
}

/**
 * Check if an actor is trying to modify another owner
 *
 * Rule: Owners have equal rights - one owner cannot modify another
 */
export function isAttemptingToModifyAnotherOwner(
  actorUserId: string,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
): boolean {
  const isSelfModification = actorUserId === targetUserId;
  const targetIsOwner = targetCurrentPermission === 'owner';
  return targetIsOwner && !isSelfModification;
}

/**
 * Check if an owner is demoting themselves
 *
 * Demotion = changing from 'owner' to 'view' or 'edit'
 */
export function isSelfDemotion(
  actorUserId: string,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
  newPermission: BudgetPermission,
): boolean {
  const isSelfModification = actorUserId === targetUserId;
  const targetIsOwner = targetCurrentPermission === 'owner';
  const isDemotion = targetIsOwner && newPermission !== 'owner';
  return isSelfModification && isDemotion;
}

/**
 * Check if an owner is trying to remove themselves (leave budget)
 */
export function isSelfRemovalAsOwner(
  actorUserId: string,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
): boolean {
  const isSelfRemoval = actorUserId === targetUserId;
  const targetIsOwner = targetCurrentPermission === 'owner';
  return isSelfRemoval && targetIsOwner;
}

/**
 * Check if this is the last owner (cannot demote/leave)
 *
 * Rule: A budget must always have at least one owner
 */
export function isLastOwner(ownerCount: number): boolean {
  return ownerCount <= 1;
}

/**
 * Check if an actor is trying to remove another owner
 *
 * Rule: Owners have equal rights - one owner cannot remove another
 */
export function isAttemptingToRemoveAnotherOwner(
  actorUserId: string,
  targetUserId: string,
  targetCurrentPermission: BudgetPermission,
): boolean {
  const isSelfRemoval = actorUserId === targetUserId;
  const targetIsOwner = targetCurrentPermission === 'owner';
  return targetIsOwner && !isSelfRemoval;
}
