/**
 * Profile Routes - Public profile pages for creators
 *
 * Displays icon sets and themes that a user has contributed to or published.
 * All authenticated users can view profiles.
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import {
  createBudgetRepository,
  createIconSetRepository,
  createThemeRepository,
  createUserRepository,
} from '../repositories';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { TraceLogger } from '../utils/logger';
import { ensurePostgresUser } from '../utils/user-helpers';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const profilesApp = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes (profiles are only for authenticated users)
profilesApp.use('*', authMiddleware);

/**
 * GET /api/profiles/:username - Get a creator's public profile
 *
 * Returns:
 * - Profile info (username, visibility flags)
 * - Icon sets the creator has contributed to (if visIconSets)
 * - Themes the creator has published (if visThemes)
 * - Public budgets (if visBudgets)
 * - Stats (likes, copies, downloads)
 */
profilesApp.get('/:username', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const username = c.req.param('username');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.get');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    logger.debug('Fetching profile', { username });

    const userRepository = createUserRepository(options);
    const iconSetRepository = createIconSetRepository(options);
    const themeRepository = createThemeRepository(options);
    const budgetRepository = createBudgetRepository(options);

    // Get the public profile info for this username
    // Returns null if user not found or profile is hidden (for non-owners)
    const profileInfo = await userRepository.getPublicProfile(
      username,
      pgUser.id,
    );

    if (!profileInfo) {
      return c.json({ error: 'Profile not found' }, 404);
    }

    // Only fetch content for visible tabs (and only if profile is visible)
    const iconSets =
      profileInfo.profileVisible && profileInfo.visIconSets
        ? await iconSetRepository.findPublishedByCreatorUsername(
            username,
            pgUser.id,
          )
        : [];

    const themes =
      profileInfo.profileVisible && profileInfo.visThemes
        ? await themeRepository.findPublishedByUsername(username, pgUser.id)
        : [];

    const budgets =
      profileInfo.profileVisible && profileInfo.visBudgets
        ? await budgetRepository.findPublicByUsername(username, pgUser.id)
        : [];

    logger.info('Profile fetched', {
      username,
      iconSetCount: iconSets.length,
      themeCount: themes.length,
      budgetCount: budgets.length,
      isOwnProfile: profileInfo.isOwnProfile,
      profileVisible: profileInfo.profileVisible,
    });

    return c.json({
      username: profileInfo.username,
      profileVisible: profileInfo.profileVisible,
      isOwnProfile: profileInfo.isOwnProfile,
      visThemes: profileInfo.visThemes,
      visIconSets: profileInfo.visIconSets,
      visBudgets: profileInfo.visBudgets,
      iconSets,
      themes,
      budgets,
    });
  } catch (error) {
    logger.error('Error fetching profile', error);
    return c.json({ error: 'Failed to fetch profile' }, 500);
  }
});

/**
 * POST /api/profiles/:username/icon-sets/:iconSetId/like - Like an icon set from profile page
 */
profilesApp.post('/:username/icon-sets/:iconSetId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('iconSetId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.likeIconSet');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.like(iconSetId, pgUser.id);

    logger.info('Icon set liked from profile', {
      iconSetId,
      userId: pgUser.id,
    });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error liking icon set', error);
    return c.json({ error: 'Failed to like icon set' }, 500);
  }
});

/**
 * DELETE /api/profiles/:username/icon-sets/:iconSetId/like - Unlike an icon set from profile page
 */
profilesApp.delete('/:username/icon-sets/:iconSetId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('iconSetId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.unlikeIconSet');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unlike(iconSetId, pgUser.id);

    logger.info('Icon set unliked from profile', {
      iconSetId,
      userId: pgUser.id,
    });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error unliking icon set', error);
    return c.json({ error: 'Failed to unlike icon set' }, 500);
  }
});

/**
 * POST /api/profiles/:username/themes/:themeId/like - Like a theme from profile page
 */
profilesApp.post('/:username/themes/:themeId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('themeId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.likeTheme');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    await themeRepository.like(themeId, pgUser.id);

    logger.info('Theme liked from profile', { themeId, userId: pgUser.id });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error liking theme', error);
    return c.json({ error: 'Failed to like theme' }, 500);
  }
});

/**
 * DELETE /api/profiles/:username/themes/:themeId/like - Unlike a theme from profile page
 */
profilesApp.delete('/:username/themes/:themeId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('themeId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.unlikeTheme');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    await themeRepository.unlike(themeId, pgUser.id);

    logger.info('Theme unliked from profile', { themeId, userId: pgUser.id });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error unliking theme', error);
    return c.json({ error: 'Failed to unlike theme' }, 500);
  }
});

/**
 * POST /api/profiles/:username/budgets/:budgetId/like - Like a budget from profile page
 */
profilesApp.post('/:username/budgets/:budgetId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('budgetId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.likeBudget');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const budgetRepository = createBudgetRepository(options);
    await budgetRepository.likeBudget(pgUser.id, budgetId);

    logger.info('Budget liked from profile', { budgetId, userId: pgUser.id });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error liking budget', error);

    // Handle specific error cases
    if (error instanceof Error) {
      if (error.message.includes('not found')) {
        return c.json({ error: 'Budget not found' }, 404);
      }
      if (error.message.includes('Cannot like')) {
        return c.json({ error: error.message }, 400);
      }
    }

    return c.json({ error: 'Failed to like budget' }, 500);
  }
});

/**
 * DELETE /api/profiles/:username/budgets/:budgetId/like - Unlike a budget from profile page
 */
profilesApp.delete('/:username/budgets/:budgetId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('budgetId');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'profiles.unlikeBudget');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const budgetRepository = createBudgetRepository(options);
    await budgetRepository.unlikeBudget(pgUser.id, budgetId);

    logger.info('Budget unliked from profile', { budgetId, userId: pgUser.id });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error unliking budget', error);
    return c.json({ error: 'Failed to unlike budget' }, 500);
  }
});

export default profilesApp;
