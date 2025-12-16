import { Hono } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { authMiddleware } from '../middleware/auth';
import { createNotificationRepository } from '../repositories/notification.repository';
import { MarkNotificationsReadRequestSchema } from '@my-eb-app/shared/schemas';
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
 */
notificationRoutes.get('/', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const notificationRepo = createNotificationRepository(options);

    const result = await notificationRepo.findByUserId(pgUser.id);

    return c.json(result);
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return c.json(
      { error: 'Failed to fetch notifications' },
      500
    );
  }
});

/**
 * GET /api/notifications/unread-count
 * Get the count of unread notifications
 */
notificationRoutes.get('/unread-count', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const notificationRepo = createNotificationRepository(options);

    const count = await notificationRepo.getUnreadCount(pgUser.id);

    return c.json({ count });
  } catch (error) {
    console.error('Error fetching unread count:', error);
    return c.json(
      { error: 'Failed to fetch unread count' },
      500
    );
  }
});

/**
 * PATCH /api/notifications/read
 * Mark notifications as read
 */
notificationRoutes.patch('/read', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const body = await validateRequestBody(c, MarkNotificationsReadRequestSchema);
    if (!body) return;

    const pgUser = await ensurePostgresUser(user.uid, user.email!, options);
    const notificationRepo = createNotificationRepository(options);

    const markedCount = await notificationRepo.markAsRead(pgUser.id, body.notificationIds);

    return c.json({
      success: true,
      markedCount,
    });
  } catch (error) {
    console.error('Error marking notifications as read:', error);
    return c.json(
      { error: 'Failed to mark notifications as read' },
      500
    );
  }
});

export default notificationRoutes;
