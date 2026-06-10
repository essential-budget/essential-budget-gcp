import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import {
  RegisterPushTokenSchema,
  DeletePushTokenSchema,
} from '@my-eb-app/shared/schemas';
import { createPushTokenRepository } from '../repositories/push-token.repository';
import { createNotificationPrefsRepository } from '../repositories/notification-prefs.repository';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { validateRequestBody } from '../utils/validation-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

/**
 * Push Token Routes
 *
 * Device/browser FCM registration lifecycle. Alert preferences live under
 * /api/notifications/prefs (they cover both channels, not just push).
 * All routes require authentication; all queries are user-scoped.
 */
const pushRoutes = new Hono<{ Variables: UserContext }>();

pushRoutes.use('*', authMiddleware);

/**
 * POST /api/push/tokens
 * Register (or refresh) an FCM device token. Idempotent per token. The
 * first registration also creates the prefs row with push enabled; later
 * re-syncs never flip the master switch (the client re-posts the token on
 * every app start while permission is granted, because FCM rotates tokens).
 */
pushRoutes.post('/tokens', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  const body = await validateRequestBody(c, RegisterPushTokenSchema);
  if (!body) return;

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const userAgent = c.req.header('user-agent');

    await createPushTokenRepository(options).upsert(
      pgUser.id,
      body.token,
      body.platform,
      userAgent,
    );
    await createNotificationPrefsRepository(options).enablePushOnFirstRegistration(
      pgUser.id,
    );

    return c.json({ success: true });
  } catch (error) {
    console.error('Error registering push token:', error);
    return c.json({ error: 'Failed to register push token' }, 500);
  }
});

/**
 * DELETE /api/push/tokens
 * Remove a device token (explicit unsubscribe from this device).
 */
pushRoutes.delete('/tokens', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  const body = await validateRequestBody(c, DeletePushTokenSchema);
  if (!body) return;

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const deleted = await createPushTokenRepository(options).deleteByToken(
      pgUser.id,
      body.token,
    );
    return c.json({ success: true, deleted });
  } catch (error) {
    console.error('Error deleting push token:', error);
    return c.json({ error: 'Failed to delete push token' }, 500);
  }
});

export default pushRoutes;
