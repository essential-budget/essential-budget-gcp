import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import {
  RegisterPushTokenSchema,
  DeletePushTokenSchema,
  SetPushTokenEnabledSchema,
} from '@my-eb-app/shared/schemas';
import { createPushTokenRepository } from '../repositories/push-token.repository';
import { createNotificationPrefsRepository } from '../repositories/notification-prefs.repository';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { validateRequestBody } from '../utils/validation-helpers';
import { getAuthenticatedPgUser } from '../utils/user-helpers';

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
 *
 * Returns this DEVICE's push switch (D-017) so the settings toggle can show
 * the state of the device the user is holding without a second round trip.
 * A re-registration never changes it, so the value reflects what the user
 * last chose here.
 */
pushRoutes.post('/tokens', async (c) => {
  const options = getRepositoryOptions(c);

  const body = await validateRequestBody(c, RegisterPushTokenSchema);
  if (!body) return;

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const userAgent = c.req.header('user-agent');

    await createPushTokenRepository(options).upsert(
      pgUser.id,
      body.token,
      body.platform,
      userAgent,
    );
    await createNotificationPrefsRepository(
      options,
    ).enablePushOnFirstRegistration(pgUser.id);

    const pushEnabled = await createPushTokenRepository(options).isEnabled(
      pgUser.id,
      body.token,
    );

    return c.json({ success: true, pushEnabled: pushEnabled ?? true });
  } catch (error) {
    console.error('Error registering push token:', error);
    return c.json({ error: 'Failed to register push token' }, 500);
  }
});

/**
 * PUT /api/push/tokens/enabled
 * Turn push on or off for ONE device (defect D-017).
 *
 * The row is kept when disabling rather than deleted: the client re-registers
 * its token on every app start while OS permission is granted, so a deleted
 * row would come straight back and push would silently resume on a device the
 * user turned off. DELETE /tokens stays the "forget this device entirely"
 * operation (sign-out, token pruning).
 *
 * 404 when the token is not this user's, so a caller cannot flip a device it
 * does not own.
 */
pushRoutes.put('/tokens/enabled', async (c) => {
  const options = getRepositoryOptions(c);

  const body = await validateRequestBody(c, SetPushTokenEnabledSchema);
  if (!body) return;

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const updated = await createPushTokenRepository(options).setEnabled(
      pgUser.id,
      body.token,
      body.enabled,
    );

    if (!updated) {
      return c.json({ error: 'Push token not found' }, 404);
    }
    return c.json({ success: true, pushEnabled: body.enabled });
  } catch (error) {
    console.error('Error updating push token state:', error);
    return c.json({ error: 'Failed to update push token' }, 500);
  }
});

/**
 * DELETE /api/push/tokens
 * Remove a device token (explicit unsubscribe from this device).
 */
pushRoutes.delete('/tokens', async (c) => {
  const options = getRepositoryOptions(c);

  const body = await validateRequestBody(c, DeletePushTokenSchema);
  if (!body) return;

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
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
