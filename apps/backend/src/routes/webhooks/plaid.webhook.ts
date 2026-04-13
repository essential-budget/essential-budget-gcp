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
 * - ITEM:PENDING_EXPIRATION - Consent expiring in 7 days
 * - ITEM:USER_PERMISSION_REVOKED - User revoked access at bank
 * - TRANSACTIONS:SYNC_UPDATES_AVAILABLE - New transactions available (future)
 */
import { Hono } from 'hono';
import { z } from 'zod';
import { createPlaidRepository } from '../../repositories/plaid.repository';
import { createNotificationRepository } from '../../repositories/notification.repository';
import { createUserRepository } from '../../repositories/user.repository';
import { publishPlaidEvent, createPlaidItemUpdatedEvent } from '../../services/PlaidEventPublisher';
import { verifyPlaidWebhook } from '../../services/PlaidWebhookVerifier';
import { env, config } from '../../lib/config/env';
import { transaction } from '../../db/config';

/**
 * Minimal Zod schema for Plaid webhook payloads.
 * Validates required fields; unknown fields are passed through.
 */
const PlaidWebhookSchema = z.object({
  webhook_type: z.string().min(1),
  webhook_code: z.string().min(1),
  item_id: z.string().min(1),
  error: z.any().optional(),
  consent_expiration_time: z.string().optional(),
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
  const skipVerification = env.PLAID_ENV === 'sandbox' && config.nodeEnv === 'development';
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

  // Parse and validate body after verification
  let body: z.infer<typeof PlaidWebhookSchema>;
  try {
    const parsed = JSON.parse(rawBody);
    body = PlaidWebhookSchema.parse(parsed);
  } catch (err) {
    console.warn('[Plaid Webhook] Invalid or malformed webhook payload:', err);
    // Return 200 to prevent Plaid from retrying malformed payloads
    return c.json({ received: true });
  }

  const { webhook_type, webhook_code, item_id } = body;

  console.log(`[Plaid Webhook] ${webhook_type}:${webhook_code} for item ${item_id}`);

  // Find the item (no user context in webhooks)
  const plaidRepo = createPlaidRepository();
  const item = await plaidRepo.getItemByPlaidItemIdForWebhook(item_id);

  if (!item) {
    // Item not found - may have been deleted
    console.log(`[Plaid Webhook] Item not found: ${item_id}`);
    return c.json({ received: true });
  }

  const pgUserId = item.user_id;

  // Get Firebase UID for SSE routing
  const userRepo = createUserRepository();
  const firebaseUid = await userRepo.getFirebaseUid(pgUserId);

  try {
    switch (webhook_type) {
      case 'ITEM':
        await handleItemWebhook(
          webhook_code,
          item,
          body,
          pgUserId,
          firebaseUid
        );
        break;

      case 'TRANSACTIONS':
        await handleTransactionsWebhook(webhook_code, item, body);
        break;

      default:
        console.log(`[Plaid Webhook] Unhandled webhook type: ${webhook_type}`);
    }
  } catch (err) {
    console.error('[Plaid Webhook] Error processing webhook:', err);
    // Still return 200 to prevent Plaid from retrying
    // Log error for monitoring
  }

  // Always return 200 to acknowledge receipt
  return c.json({ received: true });
});

/**
 * Handle ITEM webhook events
 */
async function handleItemWebhook(
  webhookCode: string,
  item: PlaidItemInfo,
  body: z.infer<typeof PlaidWebhookSchema>,
  pgUserId: string,
  firebaseUid: string | null
): Promise<void> {
  const { error, consent_expiration_time } = body;

  switch (webhookCode) {
    case 'ERROR':
      if (error?.error_code === 'ITEM_LOGIN_REQUIRED') {
        // Atomically update status and create notification
        await transaction(async (tx) => {
          const plaidRepo = createPlaidRepository(tx);
          const notificationRepo = createNotificationRepository({ transactionClient: tx });

          await plaidRepo.updateItemStatus(pgUserId, item.id, 'requires_update');
          await notificationRepo.createPlaidReauthNotification(
            pgUserId,
            item.id,
            item.institution_name,
            'login_required',
            firebaseUid ?? undefined
          );
        });

        // Publish SSE event outside transaction (non-critical, fire-and-forget)
        if (firebaseUid) {
          try {
            const event = createPlaidItemUpdatedEvent(firebaseUid, item.id, 'requires_update');
            await publishPlaidEvent(event);
          } catch (sseError) {
            console.warn('[Plaid Webhook] Failed to publish SSE event:', sseError);
          }
        }

        console.log(`[Plaid Webhook] Item ${item.id} requires re-auth, notification created`);
      }
      break;

    case 'LOGIN_REPAIRED':
      // Atomically update status and create/clear notifications
      await transaction(async (tx) => {
        const plaidRepo = createPlaidRepository(tx);
        const notificationRepo = createNotificationRepository({ transactionClient: tx });

        await plaidRepo.updateItemStatus(pgUserId, item.id, 'active');
        await notificationRepo.createPlaidConnectionRestoredNotification(
          pgUserId,
          item.id,
          item.institution_name,
          firebaseUid ?? undefined
        );
      });

      // Publish SSE event outside transaction (non-critical)
      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(firebaseUid, item.id, 'active');
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn('[Plaid Webhook] Failed to publish SSE event:', sseError);
        }
      }

      console.log(`[Plaid Webhook] Item ${item.id} connection restored, notification created`);
      break;

    case 'PENDING_EXPIRATION': {
      // Single DB operation - no transaction needed
      const notificationRepo = createNotificationRepository();
      const expirationDate = consent_expiration_time
        ? new Date(consent_expiration_time)
        : undefined;

      await notificationRepo.createPlaidConsentExpiringNotification(
        pgUserId,
        item.id,
        item.institution_name,
        expirationDate,
        firebaseUid ?? undefined
      );

      console.log(
        `[Plaid Webhook] Item ${item.id} consent expiring${expirationDate ? ` on ${expirationDate.toISOString()}` : ''}, notification created`
      );
      break;
    }

    case 'USER_PERMISSION_REVOKED':
      // Atomically update status and create notification
      await transaction(async (tx) => {
        const plaidRepo = createPlaidRepository(tx);
        const notificationRepo = createNotificationRepository({ transactionClient: tx });

        await plaidRepo.updateItemStatus(pgUserId, item.id, 'disabled');
        await notificationRepo.createPlaidReauthNotification(
          pgUserId,
          item.id,
          item.institution_name,
          'permission_revoked',
          firebaseUid ?? undefined
        );
      });

      if (firebaseUid) {
        try {
          const event = createPlaidItemUpdatedEvent(firebaseUid, item.id, 'disabled');
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn('[Plaid Webhook] Failed to publish SSE event:', sseError);
        }
      }

      console.log(`[Plaid Webhook] Item ${item.id} permission revoked`);
      break;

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
  _body: z.infer<typeof PlaidWebhookSchema>
): Promise<void> {
  switch (webhookCode) {
    case 'SYNC_UPDATES_AVAILABLE':
      // New transactions available
      // For now, just log - future: could trigger badge update or auto-sync
      console.log(`[Plaid Webhook] Sync updates available for item ${item.id}`);
      break;

    case 'HISTORICAL_UPDATE':
      // Historical data ready
      console.log(`[Plaid Webhook] Historical update ready for item ${item.id}`);
      break;

    case 'INITIAL_UPDATE':
      // Initial transaction pull complete
      console.log(`[Plaid Webhook] Initial update complete for item ${item.id}`);
      break;

    default:
      console.log(`[Plaid Webhook] Unhandled TRANSACTIONS code: ${webhookCode}`);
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
