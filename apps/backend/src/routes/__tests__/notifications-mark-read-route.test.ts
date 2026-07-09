import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '00000000-0000-0000-0000-000000000001';
const NOTIFICATION_ID_1 = '10000000-0000-4000-8000-000000000001';
const NOTIFICATION_ID_2 = '10000000-0000-4000-8000-000000000002';

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (
    c: { set: (key: string, value: unknown) => void },
    next: () => Promise<void>,
  ) => {
    c.set('user', { uid: 'firebase-user-1' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../utils/user-helpers', () => ({
  getAuthenticatedPgUser: mock(async () => ({ id: PG_USER_ID })),
}));

const markAsRead = mock(async () => 2);

mock.module('../../repositories/notification.repository', () => ({
  createNotificationRepository: () => ({
    cleanupStaleBudgetInvites: mock(async () => undefined),
    findByUserId: mock(async () => ({ notifications: [], unreadCount: 0 })),
    getUnreadCount: mock(async () => 0),
    markAsRead,
  }),
}));

mock.module('../../repositories/app-update.repository', () => ({
  createAppUpdateRepository: () => ({
    getPendingUpdate: mock(async () => null),
    dismiss: mock(async () => undefined),
  }),
}));

mock.module('../../repositories/notification-prefs.repository', () => ({
  createNotificationPrefsRepository: () => ({
    get: mock(async () => ({})),
    update: mock(async () => ({})),
  }),
}));

const { default: notificationRoutes } = await import('../notifications.routes');

const app = new Hono();
app.route('/api/notifications', notificationRoutes);

describe('PATCH /api/notifications/read', () => {
  beforeEach(() => {
    markAsRead.mockClear();
  });

  it('keeps the X-Notification-Ids fallback for already-deployed clients', async () => {
    const res = await app.request('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Notification-Ids': `${NOTIFICATION_ID_1},${NOTIFICATION_ID_2}`,
      },
      body: '{ not json',
    });

    expect(res.status).toBe(200);
    expect(markAsRead).toHaveBeenCalledWith(PG_USER_ID, [
      NOTIFICATION_ID_1,
      NOTIFICATION_ID_2,
    ]);
  });

  it('ignores an empty ids header and falls back to the JSON body', async () => {
    const res = await app.request('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-Notification-Ids': '',
      },
      body: JSON.stringify({ notificationIds: [NOTIFICATION_ID_1] }),
    });

    expect(res.status).toBe(200);
    expect(markAsRead).toHaveBeenCalledWith(PG_USER_ID, [NOTIFICATION_ID_1]);
  });

  it('keeps the JSON body fallback for older clients', async () => {
    const res = await app.request('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ notificationIds: [NOTIFICATION_ID_1] }),
    });

    expect(res.status).toBe(200);
    expect(markAsRead).toHaveBeenCalledWith(PG_USER_ID, [NOTIFICATION_ID_1]);
  });

  it('returns 400 for malformed JSON when no ids header is present', async () => {
    const res = await app.request('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: '{ not json',
    });

    expect(res.status).toBe(400);
    expect(markAsRead).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid ids in the header', async () => {
    const res = await app.request('/api/notifications/read', {
      method: 'PATCH',
      headers: {
        'X-Notification-Ids': 'not-a-uuid',
      },
    });

    expect(res.status).toBe(400);
    expect(markAsRead).not.toHaveBeenCalled();
  });
});
