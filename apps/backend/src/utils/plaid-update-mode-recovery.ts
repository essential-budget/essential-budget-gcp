/**
 * Plaid item-error codes that indicate update mode cannot recover the item
 * and the user must re-link the bank from scratch.
 *
 * Sources:
 *   - https://plaid.com/docs/link/update-mode/
 *     "If you encounter an error when attempting to create a Link token for
 *      update mode on an Item with revoked permissions, create a fresh Link
 *      token for the user."
 *   - https://plaid.com/docs/errors/item/
 *     Per-code recovery flows. Update mode is documented to recover
 *     ITEM_LOGIN_REQUIRED, ACCESS_NOT_GRANTED, INVALID_CREDENTIALS, and
 *     MANUAL_VERIFICATION_REQUIRED. The codes in this set are documented
 *     to require a fresh Link token (or are unrecoverable without one).
 *
 * Routes that hit this set should return a structured 422 so the client
 * surfaces actionable guidance ("disconnect and re-add the bank") instead
 * of a generic "failed to initialize" message.
 *
 * Forward-compat: an error code not in this set defaults to the generic
 * 500 path so unhandled future codes surface in monitoring rather than
 * silently telling users their bank is unrecoverable.
 */
export const PLAID_UPDATE_MODE_UNRECOVERABLE_CODES = new Set([
  'USER_PERMISSION_REVOKED', // user revoked at the bank or via Plaid Portal
  'ITEM_NOT_FOUND', // item removed or access revoked server-side
  'ITEM_LOCKED', // institution-level lock after failed login attempts
  'ITEM_NOT_SUPPORTED', // Plaid no longer supports this account
  'ITEM_CONCURRENTLY_DELETED', // item deleted while operation in progress
]);

export function isUpdateModeUnrecoverable(plaidErrorCode: string): boolean {
  return PLAID_UPDATE_MODE_UNRECOVERABLE_CODES.has(plaidErrorCode);
}
