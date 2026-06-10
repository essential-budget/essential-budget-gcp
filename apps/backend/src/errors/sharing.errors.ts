/**
 * Typed errors for budget sharing operations
 *
 * These errors enable reliable permission enforcement by using
 * instanceof checks instead of fragile string matching on error messages.
 */

/** Base class for sharing-related errors with HTTP status code */
abstract class SharingError extends Error {
  abstract readonly statusCode: number;
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

// ============================================================================
// 403 FORBIDDEN ERRORS
// ============================================================================

/** User is trying to modify another owner (owners have equal rights) */
export class CannotModifyOwnerError extends SharingError {
  readonly statusCode = 403;
  readonly code = 'CANNOT_MODIFY_OWNER';

  constructor() {
    super(
      'Owner permissions cannot be changed by other owners. Owners can only modify their own access.',
    );
  }
}

/** User is trying to remove another owner */
export class CannotRemoveOwnerError extends SharingError {
  readonly statusCode = 403;
  readonly code = 'CANNOT_REMOVE_OWNER';

  constructor() {
    super(
      'Owners cannot remove other owners. They can only remove themselves.',
    );
  }
}

// ============================================================================
// 400 BAD REQUEST ERRORS
// ============================================================================

/** Last owner trying to demote themselves */
export class LastOwnerDemotionError extends SharingError {
  readonly statusCode = 400;
  readonly code = 'LAST_OWNER_DEMOTION';

  constructor() {
    super(
      'Cannot demote yourself: you are the only owner. Promote another user to owner first.',
    );
  }
}

/** Last owner trying to leave the budget */
export class LastOwnerLeaveError extends SharingError {
  readonly statusCode = 400;
  readonly code = 'LAST_OWNER_LEAVE';

  constructor() {
    super(
      'You are the only owner. Transfer ownership first or delete the budget.',
    );
  }
}

/** Attempting to promote a non-premium user to owner */
export class NonPremiumOwnerError extends SharingError {
  readonly statusCode = 400;
  readonly code = 'NON_PREMIUM_OWNER';

  constructor() {
    super(
      'Only users with a premium subscription can be made budget owners. The user must upgrade to premium first.',
    );
  }
}

// ============================================================================
// TYPE GUARD
// ============================================================================

/** Check if an error is a known sharing error */
export function isSharingError(
  error: unknown,
): error is
  | CannotModifyOwnerError
  | CannotRemoveOwnerError
  | LastOwnerDemotionError
  | LastOwnerLeaveError
  | NonPremiumOwnerError {
  return (
    error instanceof CannotModifyOwnerError ||
    error instanceof CannotRemoveOwnerError ||
    error instanceof LastOwnerDemotionError ||
    error instanceof LastOwnerLeaveError ||
    error instanceof NonPremiumOwnerError
  );
}
