import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { SettingsSchema, UpdateUserSchema } from '@my-eb-app/shared/schemas';

const usersApp = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply auth middleware to all routes
usersApp.use('*', authMiddleware);

// POST /api/users/login - Set/update user on login
usersApp.post('/login', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    // Get timezone from request header
    const timezone = c.req.header('X-Timezone');
    console.log('[users.ts /login] Received X-Timezone header:', timezone);
    console.log('[users.ts /login] Firebase user:', fbUser.uid, fbUser.email);

    // Find or create user
    let pgUser = await userRepository.findOrCreate(
      fbUser.uid,
      fbUser.email || '',
      fbUser.name,
      timezone,
    );
    console.log('[users.ts /login] User found/created:', pgUser.id);

    // Update login timestamp, name, and provider (only updates these fields, not profile data)
    pgUser =
      (await userRepository.updateLogin(
        pgUser.id,
        fbUser.name,
        fbUser.firebase?.sign_in_provider,
      )) || pgUser;

    return c.json(pgUser);
  } catch (error) {
    console.error('Error in user login:', error);
    return c.json({ error: 'Failed to process login' }, 500);
  }
});

// GET /api/users/profile - Get user profile
usersApp.get('/profile', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(user.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    return c.json(pgUser);
  } catch (error) {
    console.error('Error fetching user profile:', error);
    return c.json({ error: 'Failed to fetch user profile' }, 500);
  }
});

// PUT /api/users/profile - Update user profile (name, locale, timezone)
usersApp.put('/profile', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();

    // Validate input with Zod (CRITICAL for security)
    const validation = UpdateUserSchema.safeParse(body);
    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid user data',
          details: validation.error.issues,
        },
        400,
      );
    }

    const updates = validation.data;

    const userRepository = createUserRepository(options);
    // Ensure user can only update their own profile
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);
    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const updated = await userRepository.update(pgUser.id, updates);

    if (!updated) {
      return c.json({ error: 'Failed to update profile' }, 400);
    }

    return c.json(updated);
  } catch (error) {
    console.error('Error updating user profile:', error);
    return c.json({ error: 'Failed to update profile' }, 500);
  }
});

// GET /api/users/settings - Get user settings
usersApp.get('/settings', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(user.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const settings = await userRepository.loadSettings(pgUser.id);

    if (!settings) {
      return c.json({ error: 'Settings not found' }, 404);
    }

    return c.json(settings);
  } catch (error) {
    console.error('Error fetching user settings:', error);
    return c.json({ error: 'Failed to fetch settings' }, 500);
  }
});

// PATCH /api/users/settings - Update user settings
usersApp.patch('/settings', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();

    // Validate input with Zod (CRITICAL for security)
    const validation = SettingsSchema.partial().safeParse(body);
    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid settings data',
          details: validation.error.issues,
        },
        400,
      );
    }

    const settingsUpdates = validation.data;

    const userRepository = createUserRepository(options);
    // Ensure user can only update their own settings
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);
    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const updated = await userRepository.updateSettings(
      pgUser.id,
      settingsUpdates,
    );

    if (!updated) {
      return c.json({ error: 'Failed to update settings' }, 400);
    }

    return c.json(updated);
  } catch (error) {
    console.error('Error updating user settings:', error);
    return c.json({ error: 'Failed to update settings' }, 500);
  }
});

export default usersApp;
