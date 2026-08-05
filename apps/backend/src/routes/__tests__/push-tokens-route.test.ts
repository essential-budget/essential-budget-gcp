/**
 * Push token routes: per-device enablement (defect D-017).
 *
 * The settings toggle says "Enable on this device". It used to write the
 * account-level flag, so turning it off on one phone stopped push on every
 * device. The switch now rides on the token row, and these tests pin the HTTP
 * contract the client depends on: registration reports the device's state, the
 * enable endpoint is user-scoped, and disabling never deletes the row.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '00000000-0000-0000-0000-000000000001';
const DEVICE_ID = 'fcm-device-abc';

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

const upsert = mock(async () => undefined);
const deleteByToken = mock(async () => true);
const setEnabled = mock(async () => true);
const isEnabled = mock(async (): Promise<boolean | null> => true);

mock.module('../../repositories/push-token.repository', () => ({
  createPushTokenRepository: () => ({
    upsert,
    deleteByToken,
    setEnabled,
    isEnabled,
  }),
}));

const enablePushOnFirstRegistration = mock(async () => undefined);

mock.module('../../repositories/notification-prefs.repository', () => ({
  createNotificationPrefsRepository: () => ({ enablePushOnFirstRegistration }),
}));

const { default: pushRoutes } = await import('../push.routes');

const app = new Hono();
app.route('/api/push', pushRoutes);

function post(path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function put(path: string, body: unknown) {
  return app.request(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  upsert.mockClear();
  setEnabled.mockClear();
  isEnabled.mockClear();
  isEnabled.mockResolvedValue(true);
  setEnabled.mockResolvedValue(true);
});

describe('POST /api/push/tokens', () => {
  it('reports the device push state so the toggle needs no second call', async () => {
    isEnabled.mockResolvedValue(false);
    const res = await post('/api/push/tokens', {
      token: DEVICE_ID,
      platform: 'web',
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, pushEnabled: false });
  });

  it('defaults to enabled when the row state cannot be read', async () => {
    // Registering a token IS enabling push on that device, so an absent row
    // reads as on rather than silently off.
    isEnabled.mockResolvedValue(null);
    const res = await post('/api/push/tokens', {
      token: DEVICE_ID,
      platform: 'web',
    });
    expect(await res.json()).toEqual({ success: true, pushEnabled: true });
  });
});

describe('PUT /api/push/tokens/enabled', () => {
  it('turns push off for one device without deleting the row', async () => {
    const res = await put('/api/push/tokens/enabled', {
      token: DEVICE_ID,
      enabled: false,
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, pushEnabled: false });
    expect(setEnabled).toHaveBeenCalledWith(PG_USER_ID, DEVICE_ID, false);
    // Deleting would let the app-start re-registration bring the device back.
    expect(deleteByToken).not.toHaveBeenCalled();
  });

  it('turns push back on for one device', async () => {
    const res = await put('/api/push/tokens/enabled', {
      token: DEVICE_ID,
      enabled: true,
    });
    expect(res.status).toBe(200);
    expect(setEnabled).toHaveBeenCalledWith(PG_USER_ID, DEVICE_ID, true);
  });

  it('404s when the token is not this user’s', async () => {
    // The repository scopes its UPDATE by user_id and reports no rows, so a
    // caller cannot flip a device it does not own.
    setEnabled.mockResolvedValue(false);
    const res = await put('/api/push/tokens/enabled', {
      token: 'someone-elses-token',
      enabled: false,
    });
    expect(res.status).toBe(404);
  });

  it('rejects a body missing the enabled flag', async () => {
    const res = await put('/api/push/tokens/enabled', { token: DEVICE_ID });
    expect(res.status).toBe(400);
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it('rejects a body missing the token', async () => {
    const res = await put('/api/push/tokens/enabled', { enabled: true });
    expect(res.status).toBe(400);
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it('500s without leaking the underlying error', async () => {
    setEnabled.mockImplementationOnce(() => {
      throw new Error('connection reset');
    });
    const res = await put('/api/push/tokens/enabled', {
      token: DEVICE_ID,
      enabled: false,
    });

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Failed to update push token');
    expect(body.error).not.toContain('connection reset');
  });
});
