import { Hono } from 'hono';
import { z } from 'zod';
import { sql } from '../db/config';
import { requireSysCheckKey } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import { adminAuth } from '../lib/firebase-admin';
import { redisService } from '../services/redis';
import { createUserDisabledEvent } from '../types/events';
import { AuditLogger } from '../services/audit-logger';

/**
 * Admin account disable/enable endpoints.
 *
 * This is the ONLY supported ban mechanism. Disabling directly in the
 * Firebase console does not set users.disabled_at, so enforcement would lag
 * until token expiry (up to 1 hour). These endpoints:
 *   1. Set/clear users.disabled_at atomically (the auth middleware rejects
 *      disabled users on their next request, reads and writes alike).
 *   2. Toggle the Firebase account (blocks/permits token refresh, so any
 *      surface not covered by the DB check hard-cuts within 1 hour).
 *   3. Publish user:disabled so every instance force-closes the user's open
 *      SSE streams and the client signs out immediately.
 *
 * Guarded by the sys-check API key (server-to-server only).
 */
const adminUsersApp = new Hono();

const DisableUserSchema = z.object({
  email: z.string().email(),
  reason: z.string().min(1).max(500),
});

const EnableUserSchema = z.object({
  email: z.string().email(),
});

adminUsersApp.post(
  '/disable',
  requireSysCheckKey,
  jsonValidator(DisableUserSchema),
  async (c) => {
    const { email, reason } = c.req.valid('json');

    // Atomic: the disabled_at IS NULL guard makes a second call a no-op
    // instead of overwriting the original ban timestamp/reason.
    // row-security-ignore: Admin operation, protected by sys-check API key
    const [user] = await sql<Array<{ id: string; firebase_uid: string }>>`
      UPDATE users
      SET disabled_at = NOW(), disabled_reason = ${reason}
      WHERE LOWER(email) = LOWER(${email}) AND disabled_at IS NULL
      RETURNING id, firebase_uid
    `;

    if (!user) {
      return c.json(
        { error: 'User not found or already disabled', code: 'NO_OP' },
        404,
      );
    }

    // Block token refresh. Best-effort: the DB flag is the enforcement
    // mechanism; a Firebase failure must not roll back the ban.
    try {
      await adminAuth.updateUser(user.firebase_uid, { disabled: true });
    } catch (error) {
      console.error('[Admin] Failed to disable Firebase account:', error);
    }

    // Cut open SSE streams and sign the client out (best-effort).
    try {
      await redisService.publish(
        'data-changes',
        createUserDisabledEvent(user.firebase_uid),
      );
    } catch (error) {
      console.error('[Admin] Failed to publish user:disabled event:', error);
    }

    AuditLogger.logAccountDisabled({
      userId: user.id,
      metadata: { email, reason },
    });

    return c.json({ success: true, userId: user.id });
  },
);

adminUsersApp.post(
  '/enable',
  requireSysCheckKey,
  jsonValidator(EnableUserSchema),
  async (c) => {
    const { email } = c.req.valid('json');

    // row-security-ignore: Admin operation, protected by sys-check API key
    const [user] = await sql<Array<{ id: string; firebase_uid: string }>>`
      UPDATE users
      SET disabled_at = NULL, disabled_reason = NULL
      WHERE LOWER(email) = LOWER(${email}) AND disabled_at IS NOT NULL
      RETURNING id, firebase_uid
    `;

    if (!user) {
      return c.json(
        { error: 'User not found or not disabled', code: 'NO_OP' },
        404,
      );
    }

    try {
      await adminAuth.updateUser(user.firebase_uid, { disabled: false });
    } catch (error) {
      console.error('[Admin] Failed to re-enable Firebase account:', error);
    }

    AuditLogger.logAccountEnabled({
      userId: user.id,
      metadata: { email },
    });

    return c.json({ success: true, userId: user.id });
  },
);

export { adminUsersApp };
