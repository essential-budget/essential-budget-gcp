import { transaction } from '../db/config';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { PlaidService } from './PlaidService';
import { getPlaidRateLimiter } from './PlaidRateLimiter';

/**
 * Removing a user's bank connections, shared by the three paths that do it:
 * cancellation (immediate, in the Paddle webhook), account deletion (before
 * the local data goes), and the nightly reaper that clears connections left
 * behind by a lapse and retries what the other two could not confirm.
 *
 * Why it matters that Plaid is told: Plaid charges a monthly subscription per
 * connected Item and keeps charging "even if no API calls are made for the
 * Item or API calls cannot be successfully made for the Item (e.g. because
 * the Item is in an error state)". Only /item/remove ends that subscription
 * (plaid.com/docs/account/billing). Deleting our row without calling Plaid
 * throws away the access token, which is the only way to stop the charge, so
 * the Item would bill for as long as the account exists.
 */

export interface PlaidTeardownResult {
  /** Items whose access token Plaid confirmed as removed. */
  removed: number;
  /** Items still present locally because Plaid did not confirm removal. */
  retained: number;
  /** One message per item that could not be removed, for the job log. */
  failures: string[];
}

/** Plaid error codes meaning the Item is already gone. Removal is idempotent. */
const ALREADY_REMOVED_CODES = new Set([
  'ITEM_NOT_FOUND',
  'ITEM_CONCURRENTLY_DELETED',
]);

function plaidErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Remove every Plaid connection belonging to one user.
 *
 * @param options.keepOnRemoteFailure
 *   `true` (every current caller): if Plaid does not confirm removal, keep
 *   the local row so a later attempt can try again with the same token.
 *   Deleting it would strand a billable Item at Plaid with no way to reach
 *   it. For cancellation, the nightly reaper retries the kept rows
 *   immediately; for the reaper itself, the next run does.
 *   `false`: delete locally even without Plaid's confirmation, accepting a
 *   stranded billable Item to get the local data gone. No caller does this
 *   today: cancellation used to, on the false premise that a reaper "orphan
 *   sweep" would find the deleted rows again (D-013).
 */
export async function removePlaidConnectionsForUser(
  pgUserId: string,
  options: { keepOnRemoteFailure: boolean },
): Promise<PlaidTeardownResult> {
  const plaidRepo = createPlaidRepository();
  const items = await plaidRepo.getItemsByUserId(pgUserId);

  if (items.length === 0) {
    return { removed: 0, retained: 0, failures: [] };
  }

  const plaidService = new PlaidService(getPlaidRateLimiter());
  const confirmedRemoved: string[] = [];
  const failures: string[] = [];

  for (const item of items) {
    try {
      const accessToken = await plaidRepo.getAccessToken(pgUserId, item.id);
      if (!accessToken) {
        // No usable token means no way to reach Plaid, so nothing can be
        // stopped remotely and keeping the row achieves nothing.
        confirmedRemoved.push(item.id);
        continue;
      }
      await plaidService.removeItem(accessToken);
      confirmedRemoved.push(item.id);
    } catch (error) {
      if (ALREADY_REMOVED_CODES.has(plaidErrorCode(error) ?? '')) {
        confirmedRemoved.push(item.id);
        continue;
      }
      const reason = error instanceof Error ? error.message : String(error);
      failures.push(`item ${item.id} (${item.institution_name}): ${reason}`);
      if (!options.keepOnRemoteFailure) {
        confirmedRemoved.push(item.id);
      }
    }
  }

  if (confirmedRemoved.length === 0) {
    return { removed: 0, retained: items.length, failures };
  }

  await transaction(async (txClient) => {
    // Clear the forward pointer from every budget account the user can reach.
    // Scoped through budget_access so this cannot touch another user's budget.
    // row-security-ignore: system teardown, user_id supplied by the caller and
    // the update is constrained to budgets this user has access to.
    await txClient`
      UPDATE accounts a
      SET plaid_account_id = NULL
      FROM budget_access ba
      WHERE a.budget_id = ba.budget_id
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND a.plaid_account_id IS NOT NULL
    `;

    const txPlaidRepo = createPlaidRepository(txClient);
    for (const itemId of confirmedRemoved) {
      await txPlaidRepo.deleteItem(pgUserId, itemId);
    }
  });

  return {
    removed: confirmedRemoved.length,
    retained: items.length - confirmedRemoved.length,
    failures,
  };
}
