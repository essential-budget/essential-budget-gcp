/**
 * Typed errors for account operations.
 *
 * Uses instanceof checks rather than string matching on messages, matching
 * the sharing errors, so a route can map to the right status code reliably.
 */

/** Base class for account errors that carry an HTTP status code. */
export abstract class AccountError extends Error {
  abstract readonly statusCode: 400 | 403;
  abstract readonly code: string;

  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

// ============================================================================
// 400 BAD REQUEST ERRORS
// ============================================================================

/**
 * The named replacement is not a valid destination for an account's flows.
 *
 * One shape covers every reason (the account itself, missing, another budget,
 * or a budget the caller cannot edit), so the answer never tells a caller
 * whether an id exists in a budget they cannot see. The replacement matters
 * because `flows.account_id` is ON DELETE CASCADE: flows moved onto the
 * account being deleted would be deleted with it, and an account from another
 * budget would leave this budget's flows pointing across budgets.
 */
export class InvalidReplacementAccountError extends AccountError {
  readonly statusCode = 400;
  readonly code = 'INVALID_REPLACEMENT_ACCOUNT';

  constructor() {
    super('The replacement must be another account in this budget.');
  }
}

// ============================================================================
// 403 FORBIDDEN ERRORS
// ============================================================================

/**
 * A collaborator with edit access tried to delete a bank-linked account.
 *
 * Unlinking is already owner-only (plaid-manage.routes DELETE
 * /accounts/:id/link), but deleting the account detaches the same bank link as
 * a side effect (plaid_accounts.budget_account_id is ON DELETE SET NULL), so
 * edit access here would have routed around that restriction.
 */
export class OwnerRequiredForLinkedAccountError extends AccountError {
  readonly statusCode = 403;
  readonly code = 'OWNER_REQUIRED_FOR_LINKED_ACCOUNT';

  constructor() {
    super(
      'You must be the budget owner to delete an account linked to a bank.',
    );
  }
}

export function isAccountError(error: unknown): error is AccountError {
  return error instanceof AccountError;
}
