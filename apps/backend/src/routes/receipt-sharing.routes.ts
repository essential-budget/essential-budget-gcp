import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createReceiptShareSettingsRepository } from '../repositories';
import { UpdateReceiptShareSettingsSchema } from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { jsonValidator } from '../utils/validation-helpers';
import { getAuthenticatedPgUser } from '../utils/user-helpers';

/**
 * Receipt sharing routes (receipt Plan 2, Phase A; decisions 7 + 8 + 10).
 *
 * Account-level, NOT budget-scoped: a single per-user "share my receipts"
 * toggle (OFF by default, retroactive). Mirrors the notification-prefs pattern
 * (authMiddleware + getAuthenticatedPgUser), so a user only ever reads/writes
 * their own row. The shared pool this feeds is Plan 2.5; only the consent
 * toggle + record live here.
 */
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
}

const receiptSharingApp = new Hono<{ Variables: UserContext }>();
receiptSharingApp.use('*', authMiddleware);

/** GET /api/receipt-sharing - the caller's current sharing settings (or the
 * not-shared / not-yet-prompted defaults when they have no row). */
receiptSharingApp.get('/', async (c) => {
  const options = getRepositoryOptions(c);
  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const settings = await createReceiptShareSettingsRepository(options).get(
      pgUser.id,
    );
    return c.json(settings);
  } catch (error) {
    console.error('[ReceiptSharing] Failed to fetch settings:', error);
    return c.json({ error: 'Failed to fetch sharing settings' }, 500);
  }
});

/** PUT /api/receipt-sharing - set the toggle. Any call records the explicit
 * first-scan decision; { enabled: false } is how "Not now" is recorded. */
receiptSharingApp.put(
  '/',
  jsonValidator(UpdateReceiptShareSettingsSchema),
  async (c) => {
    const options = getRepositoryOptions(c);
    const body = c.req.valid('json');
    try {
      const pgUser = await getAuthenticatedPgUser(c, options);
      const settings = await createReceiptShareSettingsRepository(
        options,
      ).update(pgUser.id, body);
      return c.json(settings);
    } catch (error) {
      console.error('[ReceiptSharing] Failed to update settings:', error);
      return c.json({ error: 'Failed to update sharing settings' }, 500);
    }
  },
);

export default receiptSharingApp;
