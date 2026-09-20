/**
 * Plaid connection cap and the copy shown when a user is at it.
 *
 * Plaid bills Transactions + Recurring Transactions per connected *account*
 * (not per bank Item). This cap is the product limit that keeps that cost
 * bounded. Enforcement belongs in the backend; the UI uses the same number
 * so the picker cannot offer more than the API will accept.
 */
export const PLAID_MAX_CONNECTED_ACCOUNTS = 2;

export const PLAID_ACCOUNT_LIMIT_MESSAGE =
  'You can connect up to 2 bank accounts. Disconnect one to add another.';

export function atPlaidAccountLimit(existingCount: number): boolean {
  return existingCount >= PLAID_MAX_CONNECTED_ACCOUNTS;
}

export function wouldExceedPlaidAccountLimit(
  existingCount: number,
  incomingCount: number,
): boolean {
  return existingCount + incomingCount > PLAID_MAX_CONNECTED_ACCOUNTS;
}

/** How many connected Plaid accounts a user already has across every Item. */
export function countConnectedPlaidAccounts(
  items: ReadonlyArray<{ accounts?: ReadonlyArray<unknown> }>,
): number {
  return items.reduce((sum, item) => sum + (item.accounts?.length ?? 0), 0);
}

/**
 * Keep only as many newly authorised accounts as the cap still has room for.
 * Existing over-cap connections are left as they are; extras are not stored.
 */
export function takeAccountsUnderCap<T>(
  existingCount: number,
  incoming: readonly T[],
): T[] {
  const slots = Math.max(0, PLAID_MAX_CONNECTED_ACCOUNTS - existingCount);
  return incoming.slice(0, slots);
}
