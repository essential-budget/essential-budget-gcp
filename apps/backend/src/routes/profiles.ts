/**
 * Profile Routes - Public profile pages for creators
 *
 * Displays icon sets and themes that a user has contributed to or published.
 * All authenticated users can view profiles.
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createIconSetRepository, createThemeRepository, createUserRepository } from '../repositories';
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
 * - Profile info (username, displayName, bio, avatar)
 * - Icon sets the creator has contributed to (icons with their username)
 * - Themes the creator has published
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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    logger.debug('Fetching profile', { username });

    const userRepository = createUserRepository(options);
    const iconSetRepository = createIconSetRepository(options);
    const themeRepository = createThemeRepository(options);

    // Get the public profile info for this username
    const profileInfo = await userRepository.getPublicProfile(username);

    if (!profileInfo) {
      return c.json({ error: 'Profile not found' }, 404);
    }

    // Get icon sets that this creator has contributed to (published with their icons)
    const iconSets = await iconSetRepository.findPublishedByCreatorUsername(username, pgUser.id);

    // Get themes that this creator has published
    const themes = await themeRepository.findPublishedByUsername(username, pgUser.id);

    logger.info('Profile fetched', { username, iconSetCount: iconSets.length, themeCount: themes.length });

    return c.json({
      username: profileInfo.username,
      displayName: profileInfo.displayName,
      bio: profileInfo.bio,
      avatar: profileInfo.avatar,
      iconSets,
      themes,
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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.like(iconSetId, pgUser.id);

    logger.info('Icon set liked from profile', { iconSetId, userId: pgUser.id });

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unlike(iconSetId, pgUser.id);

    logger.info('Icon set unliked from profile', { iconSetId, userId: pgUser.id });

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    await themeRepository.unlike(themeId, pgUser.id);

    logger.info('Theme unliked from profile', { themeId, userId: pgUser.id });

    return c.json({ success: true });
  } catch (error) {
    logger.error('Error unliking theme', error);
    return c.json({ error: 'Failed to unlike theme' }, 500);
  }
});

export default profilesApp;
