import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository, createBudgetRepository } from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { SettingsSchema, UpdateUserSchema } from '@my-eb-app/shared/schemas';
import { verifyAuth } from '../lib/firebase-admin';

const usersApp = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string };
}>();

// Apply auth middleware to all routes EXCEPT /login
usersApp.use('*', async (c, next) => {
  // Skip middleware for OPTIONS requests (CORS preflight)
  if (c.req.method === 'OPTIONS') {
    return next();
  }

  // Skip middleware for /login endpoint
  if (c.req.path.endsWith('/login') && c.req.method === 'POST') {
    return next();
  }
  // Apply authMiddleware for all other routes
  return authMiddleware(c, next);
});

// POST /api/users/login - Set/update user on login with geo-blocking enforcement
// NOTE: This route does NOT use authMiddleware because it handles geo-blocking inline
// and needs to return proper error codes for the frontend to display
usersApp.post('/login', async (c) => {
  // Manually verify Firebase token (don't use authMiddleware which has its own geo-blocking)
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json(
      {
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
      },
      401,
    );
  }

  const token = authHeader.substring(7);
  let fbUser: DecodedIdToken;
  try {
    fbUser = await verifyAuth(token);
  } catch (error) {
    console.error('Token verification failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
      },
      401,
    );
  }

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);

    // Get timezone from request header
    const timezone = c.req.header('X-Timezone');

    // Get geolocation data from Load Balancer headers
    const clientCountry = c.req.header('X-Client-Region') || 'US';
    const clientIP =
      c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
      c.req.header('X-Real-IP') ||
      '127.0.0.1'; // Use localhost IP for local development
    const attestationId = c.req.header('X-Attestation-ID');

    // Check if user already exists
    const existingUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (existingUser) {
      // EXISTING USER - Check if they signed up from US
      if (existingUser.signup_country === 'US') {
        // sql-injection-ignore: Logging only, not a SQL query - US resident traveling
        console.log( // sql-injection-ignore
          `[GEO-BLOCKING] Existing US user ${existingUser.id} accessing from ${clientCountry} - ALLOWED`,
        );

        // Update login timestamp
        const updatedUser = await userRepository.updateLogin(
          existingUser.id,
          fbUser.name,
          fbUser.firebase?.sign_in_provider,
        );

        return c.json(updatedUser || existingUser);
      } else {
        // Non-US signup_country - should not exist, delete and reject
        console.error(
          `[GEO-BLOCKING] Non-US user ${existingUser.id} found with signup_country=${existingUser.signup_country} - DELETING`,
        );

        // Delete the user from our database
        await userRepository.delete(existingUser.id);

        // Delete Firebase user
        const { deleteUser } = await import('../lib/firebase-admin');
        try {
          await deleteUser(fbUser.uid);
        } catch (fbError) {
          console.error(
            '[GEO-BLOCKING] Failed to delete Firebase user:',
            fbError,
          );
        }

        return c.json(
          {
            error: 'Account not eligible for access',
            code: 'GEO_BLOCKED_EXISTING_NON_US',
          },
          403,
        );
      }
    }

    // NEW USER SIGNUP - Enforce US-only policy
    if (clientCountry !== 'US') {
      // sql-injection-ignore: Logging only, not a SQL query - non-US signup rejection
      console.error( // sql-injection-ignore
        `[GEO-BLOCKING] New signup attempt from ${clientCountry} - REJECTED`,
      );

      // Update attestation record if present
      if (attestationId) {
        try {
          const { sql } = await import('../db/config');
          await sql`
            UPDATE attestations
            SET resulted_in_signup = false,
                firebase_uid = ${fbUser.uid},
                existing_user = false,
                rejection_reason = 'Non-US IP for new signup'
            WHERE attestation_id = ${attestationId}
          `;
        } catch (attestError) {
          console.error(
            '[GEO-BLOCKING] Failed to update attestation:',
            attestError,
          );
        }
      }

      // Delete Firebase user (they should not have been able to sign up)
      const { deleteUser } = await import('../lib/firebase-admin');
      try {
        await deleteUser(fbUser.uid);
      } catch (fbError) {
        console.error(
          '[GEO-BLOCKING] Failed to delete Firebase user:',
          fbError,
        );
      }

      return c.json(
        {
          error: 'New signups are only available from the United States',
          code: 'GEO_BLOCKED_NEW_NON_US',
        },
        403,
      );
    }

    // sql-injection-ignore: Logging only, not a SQL query - new US user signup allowed
    console.log( // sql-injection-ignore
      `[GEO-BLOCKING] New US signup from ${clientCountry} - ALLOWED`
    );

    const pgUser = await userRepository.create(
      fbUser.uid,
      fbUser.email || '',
      fbUser.name,
      timezone,
      clientCountry,
      clientIP,
      !!attestationId, // attested_us_resident = true if attestation exists
    );

    // Update attestation record if present
    if (attestationId) {
      try {
        const { sql } = await import('../db/config');
        await sql`
          UPDATE attestations
          SET resulted_in_signup = true,
              firebase_uid = ${fbUser.uid},
              user_id = ${pgUser.id},
              existing_user = false
          WHERE attestation_id = ${attestationId}
        `;
      } catch (attestError) {
        console.error(
          '[GEO-BLOCKING] Failed to update attestation:',
          attestError,
        );
      }
    }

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
    console.log('[Settings] Updating settings:', settingsUpdates);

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
    console.log('[Settings] Updated settings result:', updated);

    if (!updated) {
      return c.json({ error: 'Failed to update settings' }, 400);
    }

    return c.json(updated);
  } catch (error) {
    console.error('Error updating user settings:', error);
    return c.json({ error: 'Failed to update settings' }, 500);
  }
});

// GET /api/users/sole-owned-budgets - Get budgets where user is the sole/last owner
// Used for account deletion warnings
usersApp.get('/sole-owned-budgets', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const budgetRepository = createBudgetRepository(options);
    const budgets = await budgetRepository.getSoleOwnedBudgets(pgUser.id);

    return c.json({ budgets });
  } catch (error) {
    console.error('Error fetching sole-owned budgets:', error);
    return c.json({ error: 'Failed to fetch sole-owned budgets' }, 500);
  }
});

// DELETE /api/users/account - Permanently delete user account and all associated data
usersApp.delete('/account', async (c) => {
  const user = c.get('user');
  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(user.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    // Delete all PostgreSQL data (cascades via fn_delete_user)
    await userRepository.delete(pgUser.id);

    // Delete Firebase user
    const { deleteUser } = await import('../lib/firebase-admin');
    try {
      await deleteUser(user.uid);
    } catch (fbError) {
      // Log but don't fail - PostgreSQL data is already deleted
      console.error('[Account Deletion] Failed to delete Firebase user:', fbError);
    }

    return c.json({ success: true, message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Error deleting user account:', error);
    return c.json({ error: 'Failed to delete account' }, 500);
  }
});

export default usersApp;
