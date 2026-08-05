/**
 * Typed errors for account operations.
 *
 * Uses instanceof checks rather than string matching on messages, matching
 * the sharing errors, so a route can map to the right status code reliably.
 */

/** Base class for account errors that carry an HTTP status code. */
abstract class AccountError extends Error {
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

export function isAccountError(
  error: unknown,
): error is OwnerRequiredForLinkedAccountError {
  return error instanceof OwnerRequiredForLinkedAccountError;
}
