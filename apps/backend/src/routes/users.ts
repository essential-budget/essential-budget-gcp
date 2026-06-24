import { Hono } from 'hono';
import admin from 'firebase-admin';
import { authMiddleware } from '../middleware/auth';
import { getCorrelationId } from '../middleware/correlationId';
import { sql } from '../db/config';
import { AuditLogger } from '../services/audit-logger';
import {
  createUserRepository,
  createBudgetRepository,
  createAIUsageRepository,
  createSubscriptionRepository,
} from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type { User } from '../types/frontend-types';
import { getRepositoryOptions } from '../utils/repository-helpers';
import {
  SettingsSchema,
  UpdateUserSchema,
  UsernameSchema,
  UpdateProfileSchema,
  isReservedUsername,
} from '@my-eb-app/shared/schemas';
import { verifyAuth } from '../lib/firebase-admin';
import { getContentModerationProvider } from '../lib/ai-providers/content-moderation.provider';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { cancelPaddleSubscription } from '../lib/services/paddle-client';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';

const usersApp = new Hono<{
  Variables: { user: DecodedIdToken; pgUserId: string; pgUser: User };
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

  // In emulator mode, custom tokens don't include email in the JWT payload
  // Look up the user's email from Firebase Auth if missing
  if (!fbUser.email) {
    try {
      const firebaseUser = await admin.auth().getUser(fbUser.uid);
      fbUser = { ...fbUser, email: firebaseUser.email };
    } catch {
      // User might not have an email (e.g., anonymous auth)
    }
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

    // Account-status enforcement (migration 070). This route bypasses
    // requireAuth, so it needs its own check; without it a disabled user
    // could read their profile and record logins here.
    if (
      existingUser &&
      (existingUser as User & { disabled_at?: Date | null }).disabled_at
    ) {
      return c.json(
        {
          error: 'Account disabled',
          code: 'ACCOUNT_DISABLED',
          message:
            'This account has been disabled. Contact support if you believe this is an error.',
        },
        403,
      );
    }

    if (existingUser) {
      // EXISTING USER - Check if they signed up from US
      if (existingUser.signup_country === 'US') {
        // sql-injection-ignore: Logging only, not a SQL query - US resident traveling
        console.log(
          // sql-injection-ignore
          `[GEO-BLOCKING] Existing US user ${existingUser.id} accessing from ${clientCountry} - ALLOWED`,
        );

        // Update login timestamp
        const updatedUser = await userRepository.updateLogin(
          existingUser.id,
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

        AuditLogger.logAccountDeleted({
          userId: existingUser.id,
          metadata: {
            email: existingUser.eml,
            signupCountry: existingUser.signup_country,
            reason: 'geoblocking',
          },
        });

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
      console.error(
        // sql-injection-ignore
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
    console.log(
      // sql-injection-ignore
      `[GEO-BLOCKING] New US signup from ${clientCountry} - ALLOWED`,
    );

    const pgUser = await userRepository.create(
      fbUser.uid,
      fbUser.email || '',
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

// GET /api/users/profile/me - Get current user's profile for editing
usersApp.get('/profile/me', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    // Return profile fields for editing
    // Note: pgUser uses abbreviated field names from shared schema
    return c.json({
      username: pgUser.un || null,
      vis: pgUser.vis ?? true, // Profile visibility defaults to true
      visBudgets: pgUser.visBudgets ?? true,
      visThemes: pgUser.visThemes ?? true,
      visIconSets: pgUser.visIconSets ?? true,
    });
  } catch (error) {
    console.error('Error fetching user profile:', error);
    return c.json({ error: 'Failed to fetch profile' }, 500);
  }
});

// PUT /api/users/profile/me - Update user profile (username) with moderation
const PROFILE_MODERATION_MONTHLY_LIMIT = 100;

usersApp.put('/profile/me', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = c.req.header('X-Correlation-ID');

  try {
    const body = await c.req.json();

    // Validate input
    const validation = UpdateProfileSchema.safeParse(body);
    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid profile data',
          details: validation.error.issues,
        },
        400,
      );
    }

    const {
      un: username,
      vis: profileVisible,
      visBudgets,
      visThemes,
      visIconSets,
    } = validation.data;

    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const moderationProvider = getContentModerationProvider();
    const aiUsageRepo = createAIUsageRepository();

    // Check monthly moderation limit
    const monthlyCount = await aiUsageRepo.countMonthlyRequestsByEndpoint(
      pgUser.id,
      'users.profile.moderation',
    );

    if (monthlyCount >= PROFILE_MODERATION_MONTHLY_LIMIT) {
      return c.json(
        {
          error:
            'Monthly profile update limit reached. Please try again next month.',
          code: 'PROFILE_MONTHLY_LIMIT_EXCEEDED',
        },
        429,
      );
    }

    // Moderate username if provided and changed
    if (username && username !== pgUser.un) {
      // Validate username format
      const usernameValidation = UsernameSchema.safeParse(username);
      if (!usernameValidation.success) {
        return c.json(
          {
            error:
              usernameValidation.error.issues[0]?.message ||
              'Invalid username format',
            code: 'USERNAME_INVALID',
          },
          400,
        );
      }

      // Check for reserved usernames (brand protection)
      if (isReservedUsername(username)) {
        return c.json(
          {
            error: 'This username is not available',
            code: 'USERNAME_TAKEN',
          },
          409,
        );
      }

      const usernameModeration =
        await moderationProvider.moderateText(username);

      // Log usage
      if (usernameModeration.usage) {
        await aiUsageRepo.recordUsage({
          userId: pgUser.id,
          endpoint: 'users.profile.moderation',
          model: usernameModeration.usage.api,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          responseTimeMs: usernameModeration.usage.responseTimeMs,
          promptCostCents: 0,
          completionCostCents: 0,
          totalCostCents: usernameModeration.usage.costCents,
          correlationId,
          billingSource: 'free',
          metadata: {
            field: 'username',
            value: username,
            approved: usernameModeration.approved,
          },
        });
      }

      if (!usernameModeration.approved) {
        return c.json(
          {
            error:
              usernameModeration.rejectionReason ||
              'Username contains inappropriate content',
            code: 'USERNAME_INAPPROPRIATE',
          },
          400,
        );
      }

      // Check availability
      const available = await userRepository.isUsernameAvailable(
        username,
        pgUser.id,
      );
      if (!available) {
        return c.json(
          {
            error: 'Username is already taken',
            code: 'USERNAME_TAKEN',
          },
          409,
        );
      }
    }

    // Update profile
    await userRepository.updateProfile(pgUser.id, {
      username: username || undefined,
      profileVisible,
      budgetsVisible: visBudgets,
      themesVisible: visThemes,
      iconSetsVisible: visIconSets,
    });

    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating profile:', error);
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

    // Return empty object if no settings exist yet - all fields are optional
    return c.json(settings ?? {});
  } catch (error) {
    console.error('Error fetching user settings:', error);
    return c.json({ error: 'Failed to fetch settings' }, 500);
  }
});

// GET /api/users/bootstrap - Get initial authenticated app state in one request
usersApp.get('/bootstrap', async (c) => {
  const user = c.get('user');
  const pgUserId = c.get('pgUserId');
  if (!user || !pgUserId) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const subscriptionRepo = createSubscriptionRepository(options);
    const aiUsageRepo = createAIUsageRepository();
    const subscriptionService = createSubscriptionService();

    const [
      username,
      settings,
      budget,
      subscription,
      subscriptionStatus,
      receivedSignupCredits,
    ] = await Promise.all([
      userRepository.getUsername(pgUserId),
      userRepository.loadSettings(pgUserId),
      // The AI meter shown on bootstrap reflects ALL metered AI spend, including
      // receipt and recipe scans, which draw the same unified dollar budget.
      aiUsageRepo.checkMonthlyBudget(pgUserId, MONTHLY_AI_BUDGET_CENTS),
      subscriptionRepo.findByUserId(pgUserId),
      subscriptionService.getSubscriptionStatus(pgUserId),
      userRepository.getReceivedSignupCredits(pgUserId),
    ]);

    const percentUsed = Math.ceil((budget.usedCents / budget.limitCents) * 100);

    return c.json({
      username,
      settings: settings ?? {},
      aiQuota: {
        percentUsed,
        usedCents: budget.usedCents,
        limitCents: budget.limitCents,
        remainingCents: budget.remainingCents,
      },
      subscription: {
        subscriptionStatus: subscription?.status || 'none',
        subscriptionTier: subscriptionStatus.tier,
        isPremium: subscriptionStatus.isPremium,
        subscriptionPeriodEnd: subscription?.currentPeriodEnd || null,
        cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd || false,
        subscriptionId: subscription?.subscriptionId || null,
        receivedSignupCredits,
        manualPremiumOverride: subscription?.manualPremiumOverride || false,
        manualPremiumReason: subscription?.manualPremiumReason || null,
      },
    });
  } catch (error) {
    console.error('Error fetching user bootstrap:', error);
    return c.json({ error: 'Failed to fetch bootstrap' }, 500);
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

// GET /api/users/username - Get current user's username
usersApp.get('/username', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const username = await userRepository.getUsername(pgUser.id);
    return c.json({ username });
  } catch (error) {
    console.error('Error fetching username:', error);
    return c.json({ error: 'Failed to fetch username' }, 500);
  }
});

// GET /api/users/username/check/:username - Check if username is available
usersApp.get('/username/check/:username', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const username = c.req.param('username');
  const options = getRepositoryOptions(c);

  try {
    // Validate username format first
    const validation = UsernameSchema.safeParse(username);
    if (!validation.success) {
      return c.json({
        available: false,
        error: validation.error.issues[0]?.message || 'Invalid username format',
      });
    }

    // Check for reserved usernames (brand protection)
    if (isReservedUsername(username)) {
      return c.json({
        available: false,
        error: 'This username is not available',
      });
    }

    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    const available = await userRepository.isUsernameAvailable(
      username,
      pgUser.id,
    );
    return c.json({ available });
  } catch (error) {
    console.error('Error checking username availability:', error);
    return c.json({ error: 'Failed to check username' }, 500);
  }
});

// PUT /api/users/username - Set or update username
// Rate limited: 5/min at Cloud Armor (PUT only), 50/month per user at backend
const USERNAME_MODERATION_MONTHLY_LIMIT = 50;

usersApp.put('/username', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = c.req.header('X-Correlation-ID');

  try {
    const body = await c.req.json();

    // Validate username format
    const validation = UsernameSchema.safeParse(body.username);
    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid username',
          details: validation.error.issues,
        },
        400,
      );
    }

    const username = validation.data;

    // Check for reserved usernames (brand protection)
    if (isReservedUsername(username)) {
      return c.json(
        {
          error: 'This username is not available',
          code: 'USERNAME_TAKEN',
        },
        409,
      );
    }

    // Get user first (needed for rate limit check and logging)
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findByFirebaseUid(fbUser.uid);

    if (!pgUser) {
      return c.json({ error: 'User not found' }, 404);
    }

    // Check monthly moderation limit before calling the API
    const aiUsageRepo = createAIUsageRepository();
    const monthlyCount = await aiUsageRepo.countMonthlyRequestsByEndpoint(
      pgUser.id,
      'users.username.moderation',
    );

    if (monthlyCount >= USERNAME_MODERATION_MONTHLY_LIMIT) {
      console.warn('[Username] Monthly moderation limit exceeded:', {
        userId: pgUser.id,
        monthlyCount,
        limit: USERNAME_MODERATION_MONTHLY_LIMIT,
      });
      return c.json(
        {
          error: `You have reached the monthly limit of ${USERNAME_MODERATION_MONTHLY_LIMIT} username changes. Please try again next month.`,
          code: 'USERNAME_MONTHLY_LIMIT_EXCEEDED',
        },
        429,
      );
    }

    // Moderate username content
    const moderationProvider = getContentModerationProvider();
    const moderationResult = await moderationProvider.moderateText(username);

    // Log moderation usage (free - does not count toward AI credits limit)
    if (moderationResult.usage) {
      await aiUsageRepo.recordUsage({
        userId: pgUser.id,
        endpoint: 'users.username.moderation',
        model: moderationResult.usage.api,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        responseTimeMs: moderationResult.usage.responseTimeMs,
        promptCostCents: 0,
        completionCostCents: 0,
        totalCostCents: moderationResult.usage.costCents,
        correlationId,
        billingSource: 'free',
        metadata: {
          username,
          approved: moderationResult.approved,
          flaggedCategories: moderationResult.flaggedCategories,
        },
      });
    }

    if (!moderationResult.approved) {
      console.warn('[Username] Moderation rejected username:', {
        username,
        reason: moderationResult.rejectionReason,
        categories: moderationResult.flaggedCategories,
      });
      return c.json(
        {
          error:
            moderationResult.rejectionReason ||
            'Username contains inappropriate content',
          code: 'USERNAME_INAPPROPRIATE',
        },
        400,
      );
    }

    const success = await userRepository.setUsername(pgUser.id, username);

    if (!success) {
      return c.json(
        {
          error: 'Username is already taken',
          code: 'USERNAME_TAKEN',
        },
        409,
      );
    }

    return c.json({ username, success: true });
  } catch (error) {
    console.error('Error setting username:', error);
    return c.json({ error: 'Failed to set username' }, 500);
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

    // Get audit context
    const auditContext = {
      ipAddress:
        c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
        c.req.header('x-real-ip'),
      userAgent: c.req.header('user-agent'),
      correlationId: getCorrelationId(c),
    };

    // Cancel any active Paddle subscription before deleting the user record.
    // The local subscription row will cascade-delete with the user, but the
    // external Paddle subscription would keep billing if we proceed without
    // a confirmed cancel. Block the deletion on Paddle failure rather than
    // orphan a billing record we can no longer reach.
    const subscriptionRepo = createSubscriptionRepository(options);
    const subscription = await subscriptionRepo.findByUserId(pgUser.id);
    if (
      subscription?.subscriptionId &&
      subscription.source === 'paddle' &&
      subscription.status !== 'canceled'
    ) {
      const cancelResult = await cancelPaddleSubscription(
        subscription.subscriptionId,
      );
      if (!cancelResult.ok) {
        console.error(
          '[Account Deletion] Paddle cancel failed; refusing to delete user',
          {
            subscriptionId: subscription.subscriptionId,
            errorCode: cancelResult.errorCode,
          },
        );
        return c.json(
          {
            error:
              'Could not cancel your subscription. Please try again in a few minutes, or contact support.',
            code: 'PADDLE_CANCEL_FAILED',
          },
          503,
        );
      }
    }

    // Delete all PostgreSQL data (cascades via fn_delete_user)
    await userRepository.delete(pgUser.id, auditContext);

    AuditLogger.logAccountDeleted({
      userId: pgUser.id,
      ipAddress: auditContext.ipAddress,
      userAgent: auditContext.userAgent,
      correlationId: auditContext.correlationId,
      metadata: {
        email: pgUser.eml,
        signupDate: pgUser.up,
        reason: 'self_deletion',
      },
    });

    // Delete Firebase user
    const { deleteUser } = await import('../lib/firebase-admin');
    try {
      await deleteUser(user.uid);
    } catch (fbError) {
      // Log but don't fail - PostgreSQL data is already deleted
      console.error(
        '[Account Deletion] Failed to delete Firebase user:',
        fbError,
      );
    }

    return c.json({ success: true, message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Error deleting user account:', error);
    return c.json({ error: 'Failed to delete account' }, 500);
  }
});

// =============================================================================
// UGC CONSENT ENDPOINTS
// =============================================================================

// GET /api/users/ugc-consent - Check if user has accepted UGC consent
usersApp.get('/ugc-consent', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const pgUserId = c.get('pgUserId');
  if (!pgUserId) return c.json({ error: 'User not found' }, 404);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    const hasAccepted = await userRepository.hasAcceptedUGCConsent(pgUserId);

    return c.json({ hasAccepted });
  } catch (error) {
    console.error('Error checking UGC consent:', error);
    return c.json({ error: 'Failed to check UGC consent' }, 500);
  }
});

// POST /api/users/ugc-consent - Accept UGC consent
usersApp.post('/ugc-consent', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const pgUserId = c.get('pgUserId');
  if (!pgUserId) return c.json({ error: 'User not found' }, 404);

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);
    await userRepository.acceptUGCConsent(pgUserId);

    // Permanent audit log for compliance - records consent acceptance with context
    // Uses dedicated ugc_consent_log table (not auto-cleaned like audit_logs)
    const correlationId = getCorrelationId(c);
    const ipAddress =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'unknown';
    const userAgent = c.req.header('user-agent') || null;

    await sql`
      INSERT INTO ugc_consent_log (
        user_id,
        ip_address,
        user_agent,
        correlation_id,
        accepted_at
      ) VALUES (
        ${pgUserId}::uuid,
        ${ipAddress},
        ${userAgent},
        ${correlationId},
        NOW()
      )
    `;

    return c.json({ success: true, message: 'UGC consent accepted' });
  } catch (error) {
    console.error('Error accepting UGC consent:', error);
    return c.json({ error: 'Failed to accept UGC consent' }, 500);
  }
});

export default usersApp;
