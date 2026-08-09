/**
 * Plaid Webhook Handler
 *
 * Receives webhooks from Plaid for item status changes and transaction updates.
 * This endpoint is NOT authenticated - Plaid sends webhooks server-to-server.
 * Security is provided by webhook signature verification.
 *
 * Webhook types handled:
 * - ITEM:ERROR - Item has an error (includes ITEM_LOGIN_REQUIRED)
 * - ITEM:LOGIN_REPAIRED - Connection self-healed (bank resolved the issue)
 * - ITEM:PENDING_DISCONNECT - 7-day disconnect warning (US/Canada)
 * - ITEM:PENDING_EXPIRATION - Consent expiring in 7 days (UK/Europe)
 * - ITEM:USER_PERMISSION_REVOKED - User revoked permission for the entire item
 * - ITEM:USER_ACCOUNT_REVOKED - User revoked permission for a specific account
 * - TRANSACTIONS:SYNC_UPDATES_AVAILABLE - New transactions available (future)
 *
 * Per https://plaid.com/docs/api/items/, PENDING_DISCONNECT is the US/CA event
 * and PENDING_EXPIRATION is the UK/EU event for the same 7-day warning. The
 * app is currently configured as US-only (CountryCode.Us in PlaidService) but
 * we keep both handlers wired so a future region expansion does not silently
 * drop the warning. PENDING_DISCONNECT carries `disconnect_time` and `reason`
 * fields; PENDING_EXPIRATION carries `consent_expiration_time`. Both surface
 * the same `plaid_consent_expiring` user notification.
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { createPlaidRepository } from '../../repositories/plaid.repository';
import { createNotificationRepository } from '../../repositories/notification.repository';
import { createUserRepository } from '../../repositories/user.repository';
import {
  publishPlaidEvent,
  createPlaidItemUpdatedEvent,
} from '../../services/PlaidEventPublisher';
import { verifyPlaidWebhook } from '../../services/PlaidWebhookVerifier';
import { env, config } from '../../lib/config/env';
import { transaction } from '../../db/config';

/**
 * Minimal Zod schema for Plaid webhook payloads.
 * Validates required fields; unknown fields are passed through.
 *
 * Optional fields are listed for the webhooks we currently care about:
 *   - error: present on ITEM:ERROR
 *   - consent_expiration_time: present on ITEM:PENDING_EXPIRATION (UK/EU)
 *   - disconnect_time: present on ITEM:PENDING_DISCONNECT (US/CA)
 *   - reason: present on ITEM:PENDING_DISCONNECT (e.g. 'reauthorization_required')
 *   - account_id: present on ITEM:USER_ACCOUNT_REVOKED (the specific account)
 */
const PlaidWebhookSchema = z.object({
  webhook_type: z.string().min(1),
  webhook_code: z.string().min(1),
  item_id: z.string().min(1),
  error: z.any().optional(),
  // Date fields validated as ISO 8601 at parse time. Plaid sends these in
  // ISO 8601 per their docs; rejecting malformed strings here surfaces
  // schema drift via the route-level Zod failure path rather than
  // letting `new Date(str).toISOString()` throw RangeError downstream.
  consent_expiration_time: z.string().datetime().optional(),
  disconnect_time: z.string().datetime().optional(),
  reason: z.string().optional(),
  account_id: z.string().optional(),
});

const plaidWebhook = new Hono();

/**
 * POST /api/webhooks/plaid
 *
 * Receives webhooks from Plaid. No authentication required.
 * Signature verification provides security in production/development.
 */
plaidWebhook.post('/', async (c) => {
  // Get raw body for signature verification
  const rawBody = await c.req.text();
  const plaidVerification = c.req.header('Plaid-Verification');

  // Verify webhook signature in all environments except explicit local development sandbox.
  // Both conditions must be true to skip: sandbox mode AND development environment.
  const skipVerification =
    env.PLAID_ENV === 'sandbox' && config.nodeEnv === 'development';
  if (!skipVerification) {
    if (!plaidVerification) {
      console.warn('[Plaid Webhook] Missing verification header');
      return c.json({ error: 'Missing verification header' }, 401);
    }

    const isValid = await verifyPlaidWebhook(rawBody, plaidVerification);
    if (!isValid) {
      console.warn('[Plaid Webhook] Invalid signature');
      return c.json({ error: 'Invalid signature' }, 401);
    }
  }

  // Parse and validate body after verification. We DO want Plaid to retry
  // a signed-but-malformed payload (KEEP 7): the signature verified, so
  // the request is authentic, and a schema mismatch is more likely
  // schema drift on our side than a forged retry. Returning 422 lets Plaid
  // retry; the structured log surfaces the drift in monitoring.
  let body: z.infer<typeof PlaidWebhookSchema>;
  try {
    const parsed = JSON.parse(rawBody);
    body = PlaidWebhookSchema.parse(parsed);
  } catch (err) {
    if (err instanceof z.ZodError) {
      // Surface enough metadata to spot drift but no PII. webhook_type and
      // webhook_code may or may not be present depending on which field
      // failed; pull them defensively from the raw parsed body.
      let webhookType: unknown;
      let webhookCode: unknown;
      try {
        const parsed = JSON.parse(rawBody) as Record<string, unknown>;
        webhookType = parsed?.webhook_type;
        webhookCode = parsed?.webhook_code;
      } catch {
        // Already failed JSON.parse path; nothing to extract.
      }
      console.warn('[Plaid Webhook] Schema validation failed', {
        webhookType: typeof webhookType === 'string' ? webhookType : null,
        webhookCode: typeof webhookCode === 'string' ? webhookCode : null,
        bodySize: rawBody.length,
        issues: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          code: issue.code,
          message: issue.message,
        })),
      });
    } else {
      console.warn('[Plaid Webhook] Invalid JSON in webhook body', {
        bodySize: rawBody.length,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return c.json({ error: 'Invalid webhook payload' }, 422);
  }

  const { webhook_type, webhook_code, item_id } = body;

  console.log(
    `[Plaid Webhook] ${webhook_type}:${webhook_code} for item ${item_id}`,
  );

  try {
    // Find the item (no user context in webhooks)
    const plaidRepo = createPlaidRepository();
    const item = await plaidRepo.getItemByPlaidItemIdForWebhook(item_id);

    if (!item) {
      // Item not found - may have been deleted. Permanent, not transient:
      // acknowledge so Plaid stops resending something we can never act on.
      console.log(`[Plaid Webhook] Item not found: ${item_id}`);
      return c.json({ received: true });
    }

    const pgUserId = item.user_id;

    // Get Firebase UID for SSE routing
    const userRepo = createUserRepository();
    const firebaseUid = await userRepo.getFirebaseUid(pgUserId);

    switch (webhook_type) {
      case 'ITEM':
        await handleItemWebhook(
          webhook_code,
          item,
          body,
          pgUserId,
          firebaseUid,
        );
        break;

      case 'TRANSACTIONS':
        await handleTransactionsWebhook(webhook_code, item, body);
        break;

      default:
        console.log(`[Plaid Webhook] Unhandled webhook type: ${webhook_type}`);
    }
  } catch (err) {
    // D-064: ASK FOR THE REDELIVERY. This used to log and answer 200, which
    // told Plaid the webhook was handled, so a transient database failure
    // during ITEM:ERROR silently dropped the requires_update transition and
    // the user never got a reauth prompt - they discovered the broken link
    // as failing syncs.
    //
    // Plaid's webhook reference (https://plaid.com/docs/api/webhooks/, read
    // 2026-08-09) retries on "a non-200 response or no response within 10
    // seconds", "for up to 24 hours", each attempt delayed 4x the previous
    // starting at 30 seconds. That is exactly the window a transient failure
    // needs. Redelivery is safe because every handler here is idempotent:
    // item status is set to a value (not toggled), all three notification
    // writers go through createPlaidNotificationIdempotent's partial unique
    // index, and the account-revoked cleanup no-ops once the row is gone.
    //
    // Only genuinely unprocessable webhooks answer 2xx (unknown item above,
    // unhandled type/code inside the handlers), so a healthy deployment
    // rejects almost nothing and stays clear of Plaid's documented
    // circuit-breaker (it stops retrying an endpoint that has rejected more
    // than 90% of webhooks over 24 hours).
    console.error(
      '[Plaid Webhook] Error processing webhook, asking Plaid to retry:',
      {
        webhookType: webhook_type,
        webhookCode: webhook_code,
        itemId: item_id,
        error: err instanceof Error ? err.message : String(err),
      },
    );
    return c.json({ error: 'Webhook processing failed' }, 500);
  }

  return c.json({ received: true });
});

/**
 * Mapping for ITEM:ERROR webhook `error_code` values (KEEP 8). Sourced
 * from Plaid's documented item error codes:
 * https://plaid.com/docs/errors/item/
 *
 * `requires_update` covers the user-recoverable codes whose remedy is a
 * Link update-mode pass: bad password, expired credentials, MFA retry,
 * etc. `disabled` covers terminal codes where the item cannot be fixed
 * by re-auth (item locked at the bank, item unsupported, item not
 * found, no eligible accounts of the requested type, etc.) -- the
 * user must re-link a different account or contact support.
 *
 * Codes not in this map are not silently dropped: the handler logs a
 * structured warn so monitoring can surface them and we can extend the
 * mapping as Plaid evolves.
 */
const ITEM_ERROR_CODE_MAP: Record<string, 'requires_update' | 'disabled'> = {
  // User-recoverable via Link update mode.
  ITEM_LOGIN_REQUIRED: 'requires_update',
  INVALID_CREDENTIALS: 'requires_update',
  INSUFFICIENT_CREDENTIALS: 'requires_update',
  INVALID_MFA: 'requires_update',
  INVALID_OTP: 'requires_update',
  INVALID_PHONE_NUMBER: 'requires_update',
  PASSWORD_RESET_REQUIRED: 'requires_update',
  USER_SETUP_REQUIRED: 'requires_update',
  USER_INPUT_TIMEOUT: 'requires_update',
  MANUAL_VERIFICATION_REQUIRED: 'requires_update',
  PENDING_EXPIRATION: 'requires_update',

  // Terminal: re-auth cannot recover. User must re-link or contact support.
  ACCESS_NOT_GRANTED: 'disabled',
  INVALID_UPDATED_USERNAME: 'disabled',
  ITEM_LOCKED: 'disabled',
  ITEM_NOT_FOUND: 'disabled',
  ITEM_NOT_SUPPORTED: 'disabled',
  ITEM_CONCURRENTLY_DELETED: 'disabled',
  MFA_NOT_SUPPORTED: 'disabled',
  NO_ACCOUNTS: 'disabled',
  NO_AUTH_ACCOUNTS: 'disabled',
  NO_INVESTMENT_ACCOUNTS: 'disabled',
  NO_INVESTMENT_AUTH_ACCOUNTS: 'disabled',
  NO_LIABILITY_ACCOUNTS: 'disabled',
  PRODUCT_NOT_ENABLED: 'disabled',
  PRODUCTS_NOT_SUPPORTED: 'disabled',
  INVALID_SEND_METHOD: 'disabled',
};

/**
 * The documented ITEM_ERROR codes that must NOT change the Item's status:
 * they describe work still in progress, not a connection the user has to
 * repair (https://plaid.com/docs/errors/item/, read 2026-08-09).
 * PRODUCT_NOT_READY says to "provide a webhook or try the request again
 * later"; INSTANT_MATCH_FAILED says Plaid will itself fall back to
 * micro-deposit verification. Listing them keeps them a DELIBERATE no-op
 * rather than an unknown code, which now falls back (see below).
 */
const ITEM_ERROR_CODES_WITHOUT_STATUS_CHANGE = new Set([
  'PRODUCT_NOT_READY',
  'INSTANT_MATCH_FAILED',
]);

/**
 * Fallback for an ITEM:ERROR code that is not in ITEM_ERROR_CODE_MAP (D-064,
 * adjacent gap). The map covers the whole documented ITEM_ERROR vocabulary as
 * of 2026-08-09, so an unmapped code means Plaid added one after we last
 * looked. Dropping it silently has the same user-facing shape as the bug this
 * defect fixed: no prompt, and the breakage only surfaces as failing syncs.
 *
 * The fallback is deliberately narrow. `error_type: 'ITEM_ERROR'` is the
 * type whose codes describe an Item the user has to act on, so a new one is
 * treated as `requires_update`: the recoverable bucket, whose remedy is a
 * Link update-mode pass. Guessing that is safe in the direction that matters
 * because /refresh-link-token re-inspects the LIVE Plaid error code before
 * choosing update mode versus a fresh link, and ITEM:LOGIN_REPAIRED flips the
 * Item back to active if it heals on its own. Every other error_type
 * (INSTITUTION_ERROR, API_ERROR, RATE_LIMIT_EXCEEDED) is Plaid-side or
 * transient and must never block the user's syncs, so those stay a logged
 * no-op.
 */
function fallbackStatusForUnmappedErrorCode(
  errorCode: string | undefined,
  errorType: string | undefined,
): 'requires_update' | undefined {
  if (!errorCode || errorType !== 'ITEM_ERROR') return undefined;
  if (ITEM_ERROR_CODES_WITHOUT_STATUS_CHANGE.has(errorCode)) return undefined;
  return 'requires_update';
}

/**
 * Plaid error codes in the terminal (`disabled`) bucket that really are a
 * withdrawn permission. Everything else in that bucket ended for a reason the
 * user cannot fix at their bank's website.
 */
const PERMISSION_REVOKED_ERROR_CODES = new Set(['ACCESS_NOT_GRANTED']);

/** Which of the three reauth messages an ITEM:ERROR should produce. */
function reauthReasonFor(
  targetStatus: 'requires_update' | 'disabled',
  errorCode: string | undefined,
): 'login_required' | 'permission_revoked' | 'connection_ended' {
  if (targetStatus === 'requires_update') return 'login_required';
  return errorCode && PERMISSION_REVOKED_ERROR_CODES.has(errorCode)
    ? 'permission_revoked'
    : 'connection_ended';
}

/**
 * Parse a Plaid-supplied date string and return undefined on anything
 * that does not produce a valid Date. The route-level schema already
 * rejects malformed strings, so this is a defense-in-depth check for
 * cases where Plaid's format drifts or our schema is bypassed (e.g.
 * call-paths from tests). Logs structured metadata so monitoring can
 * surface drift instead of dropping the field silently.
 */
function parseWebhookDate(
  value: string | undefined,
  context: {
    webhookType: string;
    webhookCode: string;
    itemId: string;
    field: string;
  },
): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (isNaN(parsed.getTime())) {
    console.warn('[Plaid Webhook] Malformed date field, dropping', {
      ...context,
      received: value,
    });
    return undefined;
  }
  return parsed;
}

/**
 * Handle ITEM webhook events
 *
 * Exported so unit tests can exercise individual webhook codes (e.g.
 * PENDING_DISCONNECT field extraction, USER_ACCOUNT_REVOKED cleanup
 * routing) without needing a Plaid-signed webhook body. Tests mock the
 * repositories and assert the right calls happen for each code.
 */
export async function handleItemWebhook(
  webhookCode: string,
  item: PlaidItemInfo,
  body: z.infer<typeof PlaidWebhookSchema>,
  pgUserId: string,
  firebaseUid: string | null,
): Promise<void> {
  const {
    error,
    consent_expiration_time,
    disconnect_time,
    reason,
    account_id,
  } = body;

  switch (webhookCode) {
    case 'ERROR': {
      const errorCode =
        typeof error?.error_code === 'string' ? error.error_code : undefined;
      const errorType =
        typeof error?.error_type === 'string' ? error.error_type : undefined;
      const mappedStatus = errorCode
        ? ITEM_ERROR_CODE_MAP[errorCode]
        : undefined;
      const targetStatus =
        mappedStatus ??
        fallbackStatusForUnmappedErrorCode(errorCode, errorType);

      if (!mappedStatus) {
        // Surface the metadata either way so we can extend the map: an
        // unmapped code is drift, whether or not the fallback acted on it.
        console.warn('[Plaid Webhook] ITEM:ERROR with unmapped error_code', {
          errorCode: errorCode ?? null,
          errorType: errorType ?? null,
          itemId: item.id,
          fallbackStatus: targetStatus ?? null,
        });
      }

      if (!targetStatus) {
        // Nothing actionable: a Plaid-side or in-progress condition. Leave
        // the item alone rather than blocking the user's syncs on a guess.
        break;
      }

      // The map decides the item-level status; the reason decides which of
      // the three user-facing messages is shown. Only a genuine permission
      // withdrawal gets the "re-grant permission at your bank" advice: the
      // other terminal codes (locked item, unsupported institution, no
      // eligible accounts) have no permission for the user to re-grant.
      await transaction(async (tx) => {
        const plaidRepo = createPlaidRepository(tx);
        const notificationRepo = createNotificationRepository({
          transactionClient: tx,
        });

        await plaidRepo.updateItemStatus(pgUserId, item.id, targetStatus);
        await notificationRepo.createPlaidReauthNotification(
          pgUserId,
          item.id,
          item.institution_name,
          reauthReasonFor(targetStatus, errorCode),
          firebaseUid ?? undefined,
        );
      });

      // Publish SSE event outside transaction (non-critical, fire-and-forget)
      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(
            firebaseUid,
            item.id,
            targetStatus,
          );
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn(
            '[Plaid Webhook] Failed to publish SSE event:',
            sseError,
          );
        }
      }

      console.log(
        `[Plaid Webhook] Item ${item.id} ${targetStatus} (error_code: ${errorCode})`,
      );
      break;
    }

    case 'LOGIN_REPAIRED':
      // Atomically update status and create/clear notifications
      await transaction(async (tx) => {
        const plaidRepo = createPlaidRepository(tx);
        const notificationRepo = createNotificationRepository({
          transactionClient: tx,
        });

        await plaidRepo.updateItemStatus(pgUserId, item.id, 'active');
        await notificationRepo.createPlaidConnectionRestoredNotification(
          pgUserId,
          item.id,
          item.institution_name,
          firebaseUid ?? undefined,
        );
      });

      // Publish SSE event outside transaction (non-critical)
      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(
            firebaseUid,
            item.id,
            'active',
          );
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn(
            '[Plaid Webhook] Failed to publish SSE event:',
            sseError,
          );
        }
      }

      console.log(
        `[Plaid Webhook] Item ${item.id} connection restored, notification created`,
      );
      break;

    case 'PENDING_EXPIRATION': {
      // UK/EU 7-day warning. Plaid carries the cutoff in `consent_expiration_time`.
      const notificationRepo = createNotificationRepository();
      const expirationDate = parseWebhookDate(consent_expiration_time, {
        webhookType: 'ITEM',
        webhookCode: 'PENDING_EXPIRATION',
        itemId: item.id,
        field: 'consent_expiration_time',
      });

      await notificationRepo.createPlaidConsentExpiringNotification(
        pgUserId,
        item.id,
        item.institution_name,
        expirationDate,
        firebaseUid ?? undefined,
      );

      console.log(
        `[Plaid Webhook] Item ${item.id} consent expiring${expirationDate ? ` on ${expirationDate.toISOString()}` : ''}, notification created`,
      );
      break;
    }

    case 'PENDING_DISCONNECT': {
      // US/CA 7-day warning (the equivalent of PENDING_EXPIRATION for UK/EU).
      // Plaid carries the cutoff in `disconnect_time` and an optional `reason`.
      // The app is currently US-only (see PlaidService country codes), so this
      // is the production path that fires for US Items; PENDING_EXPIRATION is
      // kept for future region expansion. Both surface the same user-facing
      // notification because the user-side action is identical: reconnect
      // through update mode before the cutoff.
      const notificationRepo = createNotificationRepository();
      const disconnectDate = parseWebhookDate(disconnect_time, {
        webhookType: 'ITEM',
        webhookCode: 'PENDING_DISCONNECT',
        itemId: item.id,
        field: 'disconnect_time',
      });

      await notificationRepo.createPlaidConsentExpiringNotification(
        pgUserId,
        item.id,
        item.institution_name,
        disconnectDate,
        firebaseUid ?? undefined,
      );

      console.log(
        `[Plaid Webhook] Item ${item.id} pending disconnect${disconnectDate ? ` on ${disconnectDate.toISOString()}` : ''}${reason ? ` (reason: ${reason})` : ''}, notification created`,
      );
      break;
    }

    case 'USER_PERMISSION_REVOKED':
      // Atomically update status and create notification
      await transaction(async (tx) => {
        const plaidRepo = createPlaidRepository(tx);
        const notificationRepo = createNotificationRepository({
          transactionClient: tx,
        });

        await plaidRepo.updateItemStatus(pgUserId, item.id, 'disabled');
        await notificationRepo.createPlaidReauthNotification(
          pgUserId,
          item.id,
          item.institution_name,
          'permission_revoked',
          firebaseUid ?? undefined,
        );
      });

      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(
            firebaseUid,
            item.id,
            'disabled',
          );
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn(
            '[Plaid Webhook] Failed to publish SSE event:',
            sseError,
          );
        }
      }

      console.log(`[Plaid Webhook] Item ${item.id} permission revoked`);
      break;

    case 'USER_ACCOUNT_REVOKED': {
      // The user revoked access to a single account at their bank's portal
      // (not the whole item). Per https://plaid.com/docs/api/items/, the
      // integrating app should delete data associated with the revoked
      // account. Plaid sends `account_id` (the bank-side ID, mapped to our
      // plaid_accounts.account_id column) so we can scope the cleanup.
      //
      // Cleanup cascade (via FK ON DELETE):
      //   plaid_accounts row    -> deleted
      //   plaid_synced_transactions for that account -> CASCADE deleted
      //   plaid_recurring_streams for that account -> CASCADE deleted
      //   accounts.plaid_account_id forward link  -> SET NULL (budget account
      //                                                survives, just unlinked)
      //
      // No user notification is created today: the user knows they revoked
      // (they took the action), and the budget account remains usable for
      // manual transactions and file uploads. A future revision could surface
      // a notification if support tickets indicate users miss the bank-side
      // change.
      if (!account_id) {
        console.warn(
          `[Plaid Webhook] USER_ACCOUNT_REVOKED for item ${item.id} missing account_id; skipping`,
        );
        break;
      }

      const plaidRepo = createPlaidRepository();
      const result = await plaidRepo.deleteAccountByPlaidAccountId(
        pgUserId,
        item.id,
        account_id,
      );

      if (!result.deleted) {
        console.log(
          `[Plaid Webhook] USER_ACCOUNT_REVOKED for item ${item.id}, account ${account_id}: account not found locally (already removed?)`,
        );
        break;
      }

      // Publish SSE so the mobile client refreshes Linked Accounts and any
      // budget that linked to this account gets the empty-state on the
      // affected row.
      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(
            firebaseUid,
            item.id,
            'active',
          );
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn(
            '[Plaid Webhook] Failed to publish SSE event:',
            sseError,
          );
        }
      }

      console.log(
        `[Plaid Webhook] Item ${item.id} account ${account_id} revoked${result.budgetAccountId ? ` (unlinked budget account ${result.budgetAccountId})` : ''}`,
      );
      break;
    }

    default:
      console.log(`[Plaid Webhook] Unhandled ITEM code: ${webhookCode}`);
  }
}

/**
 * Handle TRANSACTIONS webhook events
 */
async function handleTransactionsWebhook(
  webhookCode: string,
  item: PlaidItemInfo,
  _body: z.infer<typeof PlaidWebhookSchema>,
): Promise<void> {
  switch (webhookCode) {
    case 'SYNC_UPDATES_AVAILABLE':
      // New transactions available
      // For now, just log - future: could trigger badge update or auto-sync
      console.log(`[Plaid Webhook] Sync updates available for item ${item.id}`);
      break;

    case 'HISTORICAL_UPDATE':
      // Historical data ready
      console.log(
        `[Plaid Webhook] Historical update ready for item ${item.id}`,
      );
      break;

    case 'INITIAL_UPDATE':
      // Initial transaction pull complete
      console.log(
        `[Plaid Webhook] Initial update complete for item ${item.id}`,
      );
      break;

    default:
      console.log(
        `[Plaid Webhook] Unhandled TRANSACTIONS code: ${webhookCode}`,
      );
  }
}

/**
 * Types for internal use
 */
interface PlaidItemInfo {
  id: string;
  user_id: string;
  plaid_item_id: string;
  institution_name: string | null;
  status: string;
}

export default plaidWebhook;
