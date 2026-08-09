// coverage-ignore-file: route module, same D-034 constraint as
// users-login.handler.ts: no unit test may import it without hanging the suite,
// so unit coverage cannot see it. Its routes are exercised by the integration
// suite (profile, settings, username, account deletion).
import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { getCorrelationId } from '../middleware/correlationId';
import { sql } from '../db/config';
import { handleUserLogin } from './users-login.handler';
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
import { getContentModerationProvider } from '../lib/ai-providers/content-moderation.provider';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { runAccountDeletion } from '../services/account-deletion.service';
import { createAccountDeletionDeps } from '../services/account-deletion.deps';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { aiCreditsFromCents } from '@my-eb-app/shared';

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

// POST /api/users/login - Set/update user on login with geo-blocking enforcement.
// The handler lives in users-login.handler.ts (see its header comment): it
// bypasses authMiddleware, carries its own account-status check, and is kept
// in a small module so the account-disabled tests can exercise it without
// importing this file's full dependency graph (D-034).
usersApp.post('/login', handleUserLogin);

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

    // Moderate username if provided and changed
    if (username && username !== pgUser.un) {
      // Only username changes consume moderation, so only they are limited;
      // a save that just flips visibility toggles must never be refused by
      // the moderation cap.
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
      // Cent fields are internal accounting; the credit fields are the
      // user-facing view of the same window (D7: meters present credits only).
      // usedCents is monthly-attributed spend; the purchased fields carry the
      // rollover pack balance for the combined meter (D8).
      aiQuota: {
        percentUsed,
        usedCents: budget.usedCents,
        limitCents: budget.limitCents,
        remainingCents: budget.remainingCents,
        purchasedBalanceCents: budget.purchasedBalanceCents,
        purchasedDrawnWindowCents: budget.purchasedDrawnWindowCents,
        ...aiCreditsFromCents(budget.usedCents, budget.limitCents),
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

    // The ordered flow (Paddle cancel -> Plaid disconnect -> consent
    // retention -> data delete -> Firebase delete) lives in
    // account-deletion.service.ts so every branch is unit-tested; both
    // external teardowns BLOCK the deletion when they cannot be confirmed,
    // because after the cascade there is no way back to either billing
    // record. The production wiring lives in account-deletion.deps.ts.
    const result = await runAccountDeletion(
      createAccountDeletionDeps({
        repositoryOptions: options,
        auditContext,
        auditMetadata: {
          email: pgUser.eml,
          signupDate: pgUser.up,
          reason: 'self_deletion',
        },
      }),
      { pgUserId: pgUser.id, firebaseUid: user.uid },
    );

    if (!result.ok) {
      return c.json({ error: result.error, code: result.code }, result.status);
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

  const pgUser = c.get('pgUser');
  if (!pgUser) return c.json({ error: 'User not found' }, 404);

  return c.json({ hasAccepted: pgUser.ugc === true });
});

// POST /api/users/ugc-consent - Accept UGC consent
usersApp.post('/ugc-consent', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const pgUserId = c.get('pgUserId');
  const pgUser = c.get('pgUser');
  if (!pgUserId || !pgUser) return c.json({ error: 'User not found' }, 404);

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

    // Email is stamped at write time so the record stays identifiable after
    // account deletion detaches user_id (D-012).
    await sql`
      INSERT INTO ugc_consent_log (
        user_id,
        email,
        ip_address,
        user_agent,
        correlation_id,
        accepted_at
      ) VALUES (
        ${pgUserId}::uuid,
        ${pgUser.eml ?? null},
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
