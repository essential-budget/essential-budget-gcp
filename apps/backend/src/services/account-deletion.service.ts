/**
 * The account-deletion flow, as a dependency-injected policy module (the
 * themes-publish-gate pattern): every branch is unit-testable without
 * mock.module, and the route stays a thin adapter.
 *
 * Order matters, and both external teardowns run BEFORE the local delete:
 *
 * 1. Cancel an active Paddle subscription. The local row cascade-deletes with
 *    the user, but the external subscription would keep billing, so a failed
 *    cancel BLOCKS deletion (there would be no way to reach it afterwards).
 * 2. Disconnect every Plaid connection, telling Plaid via /item/remove.
 *    `plaid_items` is ON DELETE CASCADE, so deleting the user first would
 *    destroy the encrypted access tokens, stranding billable Items with live
 *    bank consent at Plaid forever (D-009 audit find, fixed 2026-07-29).
 *    Unconfirmed removals keep their rows, and the deletion is BLOCKED the
 *    same way as a failed Paddle cancel: the user retries once Plaid is
 *    reachable. There is no after-the-fact sweep that could pick these up.
 * 3. Retain the consent records (D-012): stamp the surviving ugc_consent_log
 *    rows with the user's email and strip everything beyond legal necessity,
 *    BEFORE the user row goes, because the FK detaches user_id to NULL on
 *    deletion and the email is then the row's only identity.
 * 4. Delete the user's data (fn_delete_user cascade + triggers). Product
 *    knowledge is the one thing the cascade does NOT simply destroy: B13 keeps
 *    the barcode-derived facts and deletes the front-of-package photographs,
 *    and both halves live in the database rather than here (migration 139).
 *    The trigger queues the photo objects into `pending_storage_deletions` and
 *    the foreign key retains the facts with the owner cleared, so the whole
 *    retention promise commits or rolls back with the cascade itself and no
 *    step in this module can be forgotten, reordered or skipped. This module
 *    therefore has no product-deletion dependency, deliberately: a step here
 *    would be a second mechanism for something already atomic.
 * 5. Delete the Firebase user. A failure here is logged, not fatal: the
 *    PostgreSQL data is already gone.
 */

export interface AccountDeletionDeps {
  /** The user's subscription row, if any. */
  findSubscription(pgUserId: string): Promise<{
    subscriptionId?: string | null;
    source?: string | null;
    status?: string | null;
  } | null>;
  /** Cancel the external Paddle subscription. */
  cancelPaddle(subscriptionId: string): Promise<{ ok: boolean }>;
  /** Tell Plaid to remove every Item, keeping rows Plaid did not confirm. */
  removePlaidConnections(pgUserId: string): Promise<{
    removed: number;
    retained: number;
    failures: string[];
  }>;
  /**
   * Stamp the user's consent-log rows with their email and strip the fields
   * that must not outlive the account (IP address, user agent, correlation
   * id), so the rows that survive deletion retain only what is legally
   * necessary.
   */
  retainConsentRecords(pgUserId: string): Promise<void>;
  /** Delete all PostgreSQL data (cascades via fn_delete_user). */
  deleteUserData(pgUserId: string): Promise<void>;
  /** Delete the Firebase auth user. */
  deleteFirebaseUser(firebaseUid: string): Promise<void>;
  log(message: string, context?: Record<string, unknown>): void;
}

export type AccountDeletionRefusal = {
  ok: false;
  status: 503;
  code: 'PADDLE_CANCEL_FAILED' | 'PLAID_DISCONNECT_FAILED';
  error: string;
};

export type AccountDeletionResult = { ok: true } | AccountDeletionRefusal;

export async function runAccountDeletion(
  deps: AccountDeletionDeps,
  input: { pgUserId: string; firebaseUid: string },
): Promise<AccountDeletionResult> {
  const subscription = await deps.findSubscription(input.pgUserId);
  if (
    subscription?.subscriptionId &&
    subscription.source === 'paddle' &&
    subscription.status !== 'canceled'
  ) {
    const cancel = await deps.cancelPaddle(subscription.subscriptionId);
    if (!cancel.ok) {
      deps.log('[Account Deletion] Paddle cancel failed; refusing to delete', {
        pgUserId: input.pgUserId,
      });
      return {
        ok: false,
        status: 503,
        code: 'PADDLE_CANCEL_FAILED',
        error:
          'Could not cancel your subscription. Please try again in a few minutes, or contact support.',
      };
    }
  }

  const teardown = await deps.removePlaidConnections(input.pgUserId);
  if (teardown.retained > 0) {
    deps.log(
      '[Account Deletion] Plaid did not confirm removal; refusing to delete',
      { pgUserId: input.pgUserId, failures: teardown.failures },
    );
    return {
      ok: false,
      status: 503,
      code: 'PLAID_DISCONNECT_FAILED',
      error:
        'Could not disconnect your bank connections. Please try again in a few minutes, or contact support.',
    };
  }

  await deps.retainConsentRecords(input.pgUserId);
  await deps.deleteUserData(input.pgUserId);

  try {
    await deps.deleteFirebaseUser(input.firebaseUid);
  } catch (error) {
    // Log but don't fail - PostgreSQL data is already deleted
    deps.log('[Account Deletion] Failed to delete Firebase user', {
      pgUserId: input.pgUserId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return { ok: true };
}
