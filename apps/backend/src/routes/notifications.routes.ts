import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createAppUpdateRepository } from '../repositories/app-update.repository';
import { createNotificationPrefsRepository } from '../repositories/notification-prefs.repository';
import {
  MarkNotificationsReadRequestSchema,
  DismissAppUpdateRequestSchema,
  UpdateNotificationPrefsSchema,
  type Notification,
} from '@my-eb-app/shared/schemas';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { validateRequestBody } from '../utils/validation-helpers';
import { getAuthenticatedPgUser } from '../utils/user-helpers';

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const NOTIFICATION_IDS_HEADER = 'X-Notification-Ids';

function notificationIdsFromCsv(value: string): string[] {
  return value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Notification Routes
 *
 * Endpoints for managing user notifications.
 * All routes require authentication.
 */
const notificationRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
notificationRoutes.use('*', authMiddleware);

/**
 * GET /api/notifications
 * Get all notifications for the current user (max 100, most recent first)
 *
 * Query params:
 * - currentVersion: User's current app version (for merging pending app updates)
 */
notificationRoutes.get('/', async (c) => {
  const options = getRepositoryOptions(c);
  const currentVersion = c.req.query('currentVersion');

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const notificationRepo = createNotificationRepository(options);
    const appUpdateRepo = createAppUpdateRepository(options);

    // Clean up stale budget_invite notifications where the invite no longer exists
    // This handles legacy data and edge cases where cleanup didn't happen
    await notificationRepo.cleanupStaleBudgetInvites(pgUser.id);

    // Fetch user notifications
    const result = await notificationRepo.findByUserId(pgUser.id);

    // Check for pending app update if currentVersion provided
    if (currentVersion) {
      const pendingUpdate = await appUpdateRepo.getPendingUpdate(
        pgUser.id,
        currentVersion,
      );

      if (pendingUpdate) {
        // Create a notification-shaped object for the app update
        const appUpdateNotification: Notification = {
          id: pendingUpdate.id,
          type: 'app_update',
          data: {
            currentVersion,
            newVersion: pendingUpdate.version,
            releaseNotes: pendingUpdate.releaseNotes,
          },
          readAt: null, // App updates are always "unread" until dismissed
          actionedAt: null,
          responseAction: null, // App updates don't have response actions
          createdAt: pendingUpdate.createdAt,
        };

        // Add to beginning of notifications list
        result.notifications.unshift(appUpdateNotification);
        result.unreadCount += 1;
      }
    }

    return c.json(result);
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return c.json({ error: 'Failed to fetch notifications' }, 500);
  }
});

/**
 * GET /api/notifications/unread-count
 * Get the count of unread notifications
 */
notificationRoutes.get('/unread-count', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const notificationRepo = createNotificationRepository(options);

    const count = await notificationRepo.getUnreadCount(pgUser.id);

    return c.json({ count });
  } catch (error) {
    console.error('Error fetching unread count:', error);
    return c.json({ error: 'Failed to fetch unread count' }, 500);
  }
});

/**
 * PATCH /api/notifications/read
 * Mark notifications as read
 */
notificationRoutes.patch('/read', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const headerNotificationIds = c.req.header(NOTIFICATION_IDS_HEADER)?.trim();
    let requestData: unknown;

    if (headerNotificationIds) {
      // Temporary fallback for already-deployed 1.9.6 clients. New clients use
      // the JSON body path to avoid introducing another custom CORS header.
      // Keep apps/backend/src/middleware/cors.ts in sync while this fallback exists.
      requestData = {
        notificationIds: notificationIdsFromCsv(headerNotificationIds),
      };
    } else {
      try {
        requestData = await c.req.json();
      } catch {
        return c.json(
          {
            error: 'Invalid JSON',
            details: 'Request body must be valid JSON',
          },
          400,
        );
      }
    }

    const parsed = MarkNotificationsReadRequestSchema.safeParse(requestData);
    if (!parsed.success) {
      return c.json(
        {
          error: 'Invalid request data',
          details: parsed.error.issues.map((issue) => issue.message).join(', '),
        },
        400,
      );
    }

    const pgUser = await getAuthenticatedPgUser(c, options);
    const notificationRepo = createNotificationRepository(options);

    const markedCount = await notificationRepo.markAsRead(
      pgUser.id,
      parsed.data.notificationIds,
    );

    return c.json({
      success: true,
      markedCount,
    });
  } catch (error) {
    console.error('Error marking notifications as read:', error);
    return c.json({ error: 'Failed to mark notifications as read' }, 500);
  }
});

/**
 * GET /api/notifications/prefs
 * Alert preferences (in-app toast + push per type, digest settings).
 * Returns defaults when the user has never saved prefs.
 */
notificationRoutes.get('/prefs', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await getAuthenticatedPgUser(c, options);
    const prefs = await createNotificationPrefsRepository(options).get(
      pgUser.id,
    );
    return c.json(prefs);
  } catch (error) {
    console.error('Error fetching notification prefs:', error);
    return c.json({ error: 'Failed to fetch notification preferences' }, 500);
  }
});

/**
 * PUT /api/notifications/prefs
 * Partial update of alert preferences. Preferences control alerts only;
 * the notifications page listing and unread badge are unconditional.
 */
notificationRoutes.put('/prefs', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, UpdateNotificationPrefsSchema);
    if (!body) return;

    const pgUser = await getAuthenticatedPgUser(c, options);
    const prefs = await createNotificationPrefsRepository(options).update(
      pgUser.id,
      body,
    );
    return c.json(prefs);
  } catch (error) {
    console.error('Error updating notification prefs:', error);
    return c.json({ error: 'Failed to update notification preferences' }, 500);
  }
});

/**
 * POST /api/notifications/dismiss-app-update
 * Dismiss an app update notification for the current user
 */
notificationRoutes.post('/dismiss-app-update', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, DismissAppUpdateRequestSchema);
    if (!body) return;

    const pgUser = await getAuthenticatedPgUser(c, options);
    const appUpdateRepo = createAppUpdateRepository(options);

    await appUpdateRepo.dismiss(pgUser.id, body.appUpdateId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error dismissing app update:', error);
    return c.json({ error: 'Failed to dismiss app update' }, 500);
  }
});

export default notificationRoutes;
