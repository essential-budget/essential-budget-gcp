import { Hono } from 'hono';
import {
  createIconSetRepository,
  createUserRepository,
  createAIUsageRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import {
  CreateIconSetSchema,
  UpdateIconSetSchema,
  PublishIconSetSchema,
  TimePeriodSchema,
  DEFAULT_TIME_PERIOD,
  type TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';
import iconSetIconsRoutes from './icon-set-icons.routes';
import iconSetDownloadRoutes from './icon-set-download.routes';
import { redisService } from '../services/redis';
import { createIconSetChangeEvent } from '../types/events';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { getContentModerationProvider } from '../lib/ai-providers/content-moderation.provider';

/**
 * Check if an error is a revocation error (item is revoked and cannot be modified)
 */
function isRevocationError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.toLowerCase().includes('revoked')
  );
}

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const iconSetRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
iconSetRoutes.use('*', authMiddleware);

// NOTE: Sub-routes with /:id patterns (iconSetIconsRoutes, iconSetDownloadRoutes)
// are mounted AFTER discover routes below to prevent "discover" being matched as :id

// ============================================================================
// ICON SET CRUD
// ============================================================================

// GET /api/icon-sets - Get all icon sets for the authenticated user
iconSetRoutes.get('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'iconSets.getAll');

  try {
    logger.debug('Fetching icon sets for user', { userId: user.uid });
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const iconSets = await iconSetRepository.findByUserId(pgUser.id);

    logger.info(`Found ${iconSets.length} icon sets`);
    return c.json({ iconSets });
  } catch (error) {
    logger.error('Failed to fetch icon sets', error);
    return c.json({ error: 'Failed to fetch icon sets' }, 500);
  }
});

// GET /api/icon-sets/for-selection - Get icon sets for theme creation dropdown
iconSetRoutes.get('/for-selection', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const query = c.req.query('q');
    const sortBy = (c.req.query('sortBy') as 'popular' | 'likes') || 'popular';

    const iconSetRepository = createIconSetRepository(options);
    const iconSets = await iconSetRepository.getForSelection(
      pgUser.id,
      query,
      sortBy,
    );

    return c.json({ iconSets });
  } catch (error) {
    console.error('Error fetching icon sets for selection:', error);
    return c.json({ error: 'Failed to fetch icon sets' }, 500);
  }
});

// GET /api/icon-sets/public - Search public icon sets
iconSetRoutes.get('/public', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const query = c.req.query('q');
    const sortBy =
      (c.req.query('sortBy') as 'popular' | 'copies' | 'likes' | 'recent') ||
      'popular';
    const limit = Math.min(parseInt(c.req.query('limit') || '20', 10), 100);
    const offset = parseInt(c.req.query('offset') || '0', 10);
    const bookmarkedOnly = c.req.query('bookmarkedOnly') === 'true';

    const iconSetRepository = createIconSetRepository(options);
    // Single optimized query returns both icon sets and total count
    const { iconSets, totalCount } = await iconSetRepository.searchPublic(
      pgUser.id,
      query,
      sortBy,
      limit,
      offset,
      bookmarkedOnly,
    );

    return c.json({ iconSets, totalCount });
  } catch (error) {
    console.error('Error searching public icon sets:', error);
    return c.json({ error: 'Failed to search icon sets' }, 500);
  }
});

// ============================================================================
// DISCOVER (Featured Content) - MUST be before /:id routes
// ============================================================================

// GET /api/icon-sets/discover/icons - Get top-liked icons for a time period
// Query params: period (day|week|month|year), limit
iconSetRoutes.get('/discover/icons', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const periodResult = TimePeriodSchema.safeParse(c.req.query('period'));
  const period: TimePeriod = periodResult.success
    ? periodResult.data
    : DEFAULT_TIME_PERIOD;
  const limit = parseInt(c.req.query('limit') || '10', 10);
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const icons = await iconSetRepository.getTopIcons(pgUser.id, period, limit);

    return c.json({ icons });
  } catch (error) {
    console.error('Error fetching top icons:', error);
    return c.json({ error: 'Failed to fetch top icons' }, 500);
  }
});

// GET /api/icon-sets/discover/sets - Get top-liked icon sets for a time period
// Query params: period (day|week|month|year), limit
iconSetRoutes.get('/discover/sets', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const periodResult = TimePeriodSchema.safeParse(c.req.query('period'));
  const period: TimePeriod = periodResult.success
    ? periodResult.data
    : DEFAULT_TIME_PERIOD;
  const limit = parseInt(c.req.query('limit') || '10', 10);
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const iconSets = await iconSetRepository.getTopIconSets(
      pgUser.id,
      period,
      limit,
    );

    return c.json({ iconSets });
  } catch (error) {
    console.error('Error fetching top icon sets:', error);
    return c.json({ error: 'Failed to fetch top icon sets' }, 500);
  }
});

// ============================================================================
// MOUNT SUB-ROUTES (must come AFTER discover routes to prevent :id matching "discover")
// ============================================================================
iconSetRoutes.route('/', iconSetIconsRoutes);
iconSetRoutes.route('/', iconSetDownloadRoutes);

// ============================================================================
// PARAMETERIZED ROUTES (must come LAST)
// ============================================================================

// GET /api/icon-sets/:id - Get a specific icon set with icons
// Optimized: fetches icon set, icons, and version in a single database query
iconSetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);

    // Single optimized query for icon set, icons, and version
    const result = await iconSetRepository.getIconSetWithIcons(
      pgUser.id,
      iconSetId,
    );

    if (!result) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Determine if the current user owns this icon set
    const isMine = result.iconSet.creatorId === pgUser.id;

    return c.json({
      iconSet: result.iconSet,
      icons: result.icons,
      version: result.version,
      isMine,
    });
  } catch (error) {
    console.error('Error fetching icon set:', error);
    return c.json({ error: 'Failed to fetch icon set' }, 500);
  }
});

// GET /api/icon-sets/:id/metadata - Get icon set metadata only (no icons)
// Lightweight endpoint for displaying icon set name in dialogs without fetching all icons
iconSetRoutes.get('/:id/metadata', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const iconSet = await iconSetRepository.findByIdForUser(
      pgUser.id,
      iconSetId,
    );

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json({ iconSet });
  } catch (error) {
    console.error('Error fetching icon set metadata:', error);
    return c.json({ error: 'Failed to fetch icon set metadata' }, 500);
  }
});

// GET /api/icon-sets/:id/version - Get icon set version for caching
iconSetRoutes.get('/:id/version', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const version = await iconSetRepository.getVersion(pgUser.id, iconSetId);

    if (!version) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json(version);
  } catch (error) {
    console.error('Error fetching icon set version:', error);
    return c.json({ error: 'Failed to fetch version' }, 500);
  }
});

// POST /api/icon-sets - Create a new icon set
iconSetRoutes.post('/', jsonValidator(CreateIconSetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'iconSets.create');

  try {
    const validated = c.req.valid('json');
    logger.debug('Creating icon set', { name: validated.nm });

    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const iconSet = await iconSetRepository.create(pgUser.id, validated);

    // Publish SSE event for real-time sync
    const event = createIconSetChangeEvent(
      'created',
      iconSet.id,
      iconSet,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      logger.error('Failed to publish icon set created event', err);
    });

    logger.info('Icon set created successfully', { iconSetId: iconSet.id });
    return c.json({ iconSet }, 201);
  } catch (error) {
    logger.error('Failed to create icon set', error);
    return c.json({ error: 'Failed to create icon set' }, 500);
  }
});

// PUT /api/icon-sets/:id - Update an icon set
iconSetRoutes.put('/:id', jsonValidator(UpdateIconSetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);

    // Check if icon set is revoked (can't edit revoked icon sets, but CAN publish)
    const isRevoked = await iconSetRepository.isRevoked(iconSetId);
    if (isRevoked) {
      // Allow publishing a revoked icon set (only pub field, nothing else)
      const isPublishOnly =
        validated.pub === true &&
        validated.nm === undefined &&
        validated.desc === undefined &&
        validated.icnStyle === undefined &&
        validated.lineThk === undefined;

      if (!isPublishOnly) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be edited',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }
    }

    const iconSet = await iconSetRepository.update(
      pgUser.id,
      iconSetId,
      validated,
    );

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const event = createIconSetChangeEvent(
      'updated',
      iconSet.id,
      iconSet,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish icon set updated event:', err);
    });

    return c.json({ iconSet });
  } catch (error) {
    console.error('Error updating icon set:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be edited',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to update icon set' }, 500);
  }
});

// PATCH /api/icon-sets/:id - Partially update an icon set
iconSetRoutes.patch('/:id', jsonValidator(UpdateIconSetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);

    // Check if icon set is revoked (can't edit revoked icon sets, but CAN publish)
    const isRevoked = await iconSetRepository.isRevoked(iconSetId);
    if (isRevoked) {
      // Allow publishing a revoked icon set (only pub field, nothing else)
      const isPublishOnly =
        validated.pub === true &&
        validated.nm === undefined &&
        validated.desc === undefined &&
        validated.icnStyle === undefined &&
        validated.lineThk === undefined;

      if (!isPublishOnly) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be edited',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }
    }

    const iconSet = await iconSetRepository.update(
      pgUser.id,
      iconSetId,
      validated,
    );

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const event = createIconSetChangeEvent(
      'updated',
      iconSet.id,
      iconSet,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish icon set updated event:', err);
    });

    return c.json({ iconSet });
  } catch (error) {
    console.error('Error updating icon set:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be edited',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to update icon set' }, 500);
  }
});

// DELETE /api/icon-sets/:id - Delete an icon set
// Returns 409 with usage details if in use, unless force=true is provided
iconSetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const force = c.req.query('force') === 'true';
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);

    // Check if icon set is revoked (can't delete revoked icon sets)
    const isRevoked = await iconSetRepository.isRevoked(iconSetId);
    if (isRevoked) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be deleted',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }

    // If not forcing, check usage first
    if (!force) {
      const usage = await iconSetRepository.getUsage(pgUser.id, iconSetId);
      if (usage.totalBudgets > 0) {
        return c.json(
          {
            error: 'Icon set is in use by budgets',
            code: 'ICON_SET_IN_USE',
            usage: {
              totalBudgets: usage.totalBudgets,
              accessibleBudgets: usage.accessibleBudgets,
              inaccessibleCount: usage.inaccessibleCount,
            },
          },
          409,
        );
      }
    }

    const deleted = await iconSetRepository.delete(pgUser.id, iconSetId);

    if (!deleted) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    // Publish SSE event for real-time sync
    const event = createIconSetChangeEvent(
      'deleted',
      iconSetId,
      null,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish icon set deleted event:', err);
    });

    return c.json({ message: 'Icon set deleted successfully' });
  } catch (error) {
    console.error('Error deleting icon set:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be deleted',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to delete icon set' }, 500);
  }
});

// ============================================================================
// LIKE & USE
// ============================================================================

// POST /api/icon-sets/:id/like - Like an icon set
iconSetRoutes.post('/:id/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.likeIconSet(pgUser.id, iconSetId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error liking icon set:', error);
    return c.json({ error: 'Failed to like icon set' }, 500);
  }
});

// DELETE /api/icon-sets/:id/like - Unlike an icon set
iconSetRoutes.delete('/:id/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unlikeIconSet(pgUser.id, iconSetId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error unliking icon set:', error);
    return c.json({ error: 'Failed to unlike icon set' }, 500);
  }
});

// GET /api/icon-sets/:id/liked - Check if user has liked an icon set
iconSetRoutes.get('/:id/liked', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const liked = await iconSetRepository.hasLiked(pgUser.id, iconSetId);

    return c.json({ liked });
  } catch (error) {
    console.error('Error checking like status:', error);
    return c.json({ error: 'Failed to check like status' }, 500);
  }
});

// ============================================================================
// ICON ITEM LIKES
// ============================================================================

// POST /api/icon-sets/:id/icons/:iconId/like - Like an individual icon
iconSetRoutes.post('/:id/icons/:iconId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconId = c.req.param('iconId');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.likeIconItem(pgUser.id, iconId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error liking icon:', error);
    if (error instanceof Error && error.message.includes('private')) {
      return c.json({ error: error.message }, 403);
    }
    if (error instanceof Error && error.message.includes('not found')) {
      return c.json({ error: error.message }, 404);
    }
    return c.json({ error: 'Failed to like icon' }, 500);
  }
});

// DELETE /api/icon-sets/:id/icons/:iconId/like - Unlike an individual icon
iconSetRoutes.delete('/:id/icons/:iconId/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconId = c.req.param('iconId');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unlikeIconItem(pgUser.id, iconId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error unliking icon:', error);
    return c.json({ error: 'Failed to unlike icon' }, 500);
  }
});

// ============================================================================
// BOOKMARK
// ============================================================================

// POST /api/icon-sets/:id/bookmark - Toggle bookmark on an icon set
iconSetRoutes.post('/:id/bookmark', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);

    // Check current bookmark status and toggle
    const isCurrentlyBookmarked = await iconSetRepository.hasBookmarkedIconSet(
      pgUser.id,
      iconSetId,
    );
    if (isCurrentlyBookmarked) {
      await iconSetRepository.unbookmarkIconSet(pgUser.id, iconSetId);
    } else {
      await iconSetRepository.bookmarkIconSet(pgUser.id, iconSetId);
    }

    return c.json({ isBookmarked: !isCurrentlyBookmarked });
  } catch (error) {
    console.error('Error toggling bookmark:', error);
    return c.json({ error: 'Failed to toggle bookmark' }, 500);
  }
});

// DELETE /api/icon-sets/:id/bookmark - Remove bookmark from an icon set
iconSetRoutes.delete('/:id/bookmark', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unbookmarkIconSet(pgUser.id, iconSetId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error removing bookmark:', error);
    return c.json({ error: 'Failed to remove bookmark' }, 500);
  }
});

// GET /api/icon-sets/:id/bookmarked - Check if user has bookmarked an icon set
iconSetRoutes.get('/:id/bookmarked', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const bookmarked = await iconSetRepository.hasBookmarkedIconSet(
      pgUser.id,
      iconSetId,
    );

    return c.json({ bookmarked });
  } catch (error) {
    console.error('Error checking bookmark status:', error);
    return c.json({ error: 'Failed to check bookmark status' }, 500);
  }
});

// POST /api/icon-sets/:id/use - Use (reference) an icon set
iconSetRoutes.post('/:id/use', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.useIconSet(pgUser.id, iconSetId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error using icon set:', error);
    return c.json({ error: 'Failed to use icon set' }, 500);
  }
});

// Icon set publish rate limiting
// Rate limited: 5/min at Cloud Armor, 50/month per user at backend
const ICON_SET_PUBLISH_MONTHLY_LIMIT = 50;

// Minimum icons required to publish an icon set to the community
const MIN_ICONS_FOR_PUBLISH = 20;

// POST /api/icon-sets/:id/publish - Publish a customized icon set
// Requires premium subscription (AI moderation uses credits)
iconSetRoutes.post(
  '/:id/publish',
  jsonValidator(PublishIconSetSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const iconSetId = c.req.param('id');
    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'iconSets.publish');

    try {
      const validated = c.req.valid('json');
      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Check if user has premium subscription (required for AI moderation)
      const subscriptionService = createSubscriptionService(options);
      const { isPremium } = await subscriptionService.getSubscriptionStatus(
        pgUser.id,
      );
      if (!isPremium) {
        logger.warn('Non-premium user attempted to publish icon set', {
          userId: pgUser.id,
        });
        return c.json(
          {
            error: 'Premium subscription required to publish icon sets',
            code: 'PREMIUM_REQUIRED',
          },
          403,
        );
      }

      // Check monthly publish limit before proceeding
      const aiUsageRepo = createAIUsageRepository();
      const monthlyCount = await aiUsageRepo.countMonthlyRequestsByEndpoint(
        pgUser.id,
        'icon-sets.publish.moderation',
      );

      if (monthlyCount >= ICON_SET_PUBLISH_MONTHLY_LIMIT) {
        logger.warn('Monthly publish limit exceeded', {
          userId: pgUser.id,
          monthlyCount,
          limit: ICON_SET_PUBLISH_MONTHLY_LIMIT,
        });
        return c.json(
          {
            error: `You have reached the monthly limit of ${ICON_SET_PUBLISH_MONTHLY_LIMIT} icon set publications. Please try again next month.`,
            code: 'ICON_SET_PUBLISH_MONTHLY_LIMIT_EXCEEDED',
          },
          429,
        );
      }

      // Check if user has a username (required for attribution)
      const userRepository = createUserRepository(options);
      const username = await userRepository.getUsername(pgUser.id);
      if (!username) {
        logger.warn('User without username attempted to publish icon set', {
          userId: pgUser.id,
        });
        return c.json(
          {
            error:
              'A username is required to publish icon sets. Please set a username in your profile settings.',
            code: 'USERNAME_REQUIRED',
          },
          400,
        );
      }

      const iconSetRepository = createIconSetRepository(options);

      // Fetch icon set for moderation
      const iconSet = await iconSetRepository.findById(iconSetId);

      if (!iconSet) {
        return c.json({ error: 'Icon set not found' }, 404);
      }

      // Verify ownership
      if (iconSet.creatorId !== pgUser.id) {
        return c.json(
          { error: 'Not authorized to publish this icon set' },
          403,
        );
      }

      // CRITICAL: Use getEffectiveIcons (not findIconsBySetId) to get icons WITH user overrides
      // This matches what fn_publish_icon_set actually publishes, including any name/description
      // changes made via overrides. Without this, users could bypass moderation by creating
      // an override with inappropriate text after generating a moderated base icon.
      const effectiveIcons = await iconSetRepository.getEffectiveIcons(
        pgUser.id,
        iconSetId,
      );

      // Filter to only icons that will actually be published
      // (matches the WHERE clause in fn_publish_icon_set)
      // All icons are AI-generated, so we only check for SVG and moderation
      const publishableIcons = effectiveIcons.filter(
        (icon) =>
          icon.svg !== null && icon.aiPmt !== null && icon.modAt !== null,
      );

      if (publishableIcons.length === 0) {
        return c.json(
          {
            error:
              'No publishable icons found. Icon sets must contain at least one icon that has passed moderation.',
            code: 'NO_PUBLISHABLE_ICONS',
          },
          400,
        );
      }

      // Enforce minimum icon count for publishing
      if (publishableIcons.length < MIN_ICONS_FOR_PUBLISH) {
        logger.warn('Icon set has insufficient icons for publishing', {
          userId: pgUser.id,
          iconSetId,
          iconCount: publishableIcons.length,
          required: MIN_ICONS_FOR_PUBLISH,
        });
        return c.json(
          {
            error: `Icon sets must have at least ${MIN_ICONS_FOR_PUBLISH} publishable icons. This set has ${publishableIcons.length}.`,
            code: 'INSUFFICIENT_ICONS',
            iconCount: publishableIcons.length,
            required: MIN_ICONS_FOR_PUBLISH,
          },
          400,
        );
      }

      // Assemble all text content for moderation
      // Include: new name, icon set description, icon set style, and each icon's name + description
      const textParts: string[] = [];

      // Add new name being published
      textParts.push(`Icon Set Name: ${validated.nm}`);

      // Add icon set description if present
      if (iconSet.desc) {
        textParts.push(`Icon Set Description: ${iconSet.desc}`);
      }

      // Add icon set style if present
      if (iconSet.icnStyle) {
        textParts.push(`Icon Style: ${iconSet.icnStyle}`);
      }

      // Add each EFFECTIVE icon's name and description (includes override changes)
      for (const icon of publishableIcons) {
        textParts.push(`Icon "${icon.nm}": ${icon.desc}`);
      }

      const combinedText = textParts.join('\n');
      logger.debug('Moderating icon set content', {
        iconSetId,
        textLength: combinedText.length,
      });

      // Run text moderation
      const moderationProvider = getContentModerationProvider();
      const moderationResult =
        await moderationProvider.moderateText(combinedText);

      // Log moderation usage (free - does not count toward AI credits limit)
      if (moderationResult.usage) {
        const aiUsageRepo = createAIUsageRepository();
        await aiUsageRepo.recordUsage({
          userId: pgUser.id,
          endpoint: 'icon-sets.publish.moderation',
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
            iconSetId,
            approved: moderationResult.approved,
            flaggedCategories: moderationResult.flaggedCategories,
          },
        });
      }

      if (!moderationResult.approved) {
        logger.warn('Icon set content failed moderation', {
          iconSetId,
          flaggedCategories: moderationResult.flaggedCategories,
          rejectionReason: moderationResult.rejectionReason,
        });
        return c.json(
          {
            error: 'Content moderation failed',
            code: 'MODERATION_FAILED',
            rejectionReason: moderationResult.rejectionReason,
            rejectionDetails: moderationResult.rejectionDetails,
            flaggedCategories: moderationResult.flaggedCategories,
          },
          400,
        );
      }

      logger.info('Icon set content passed moderation', { iconSetId });

      // Proceed with publishing
      const newIconSetId = await iconSetRepository.publishIconSet(
        pgUser.id,
        iconSetId,
        validated.nm,
      );

      // Publish SSE event for the new public copy (owner only)
      const publishedIconSet = await iconSetRepository.findById(newIconSetId);
      if (publishedIconSet) {
        const event = createIconSetChangeEvent(
          'created',
          newIconSetId,
          publishedIconSet,
          user.uid,
          correlationId,
        );
        redisService.publish('data-changes', event).catch((err) => {
          logger.error('Failed to publish icon set published event', err);
        });
      }

      logger.info('Icon set published successfully', {
        originalId: iconSetId,
        newId: newIconSetId,
      });
      return c.json({ iconSetId: newIconSetId }, 201);
    } catch (error) {
      logger.error('Error publishing icon set', error);
      return c.json({ error: 'Failed to publish icon set' }, 500);
    }
  },
);

// ============================================================================
// LIFECYCLE MANAGEMENT
// ============================================================================

// GET /api/icon-sets/:id/usage - Get usage information for an icon set
iconSetRoutes.get('/:id/usage', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const iconSetRepository = createIconSetRepository(options);
    const usage = await iconSetRepository.getUsage(pgUser.id, iconSetId);

    return c.json({ usage });
  } catch (error) {
    console.error('Error fetching icon set usage:', error);
    return c.json({ error: 'Failed to fetch icon set usage' }, 500);
  }
});

// POST /api/icon-sets/:id/revoke - Revoke icon set permissions (owner becomes read-only)
iconSetRoutes.post('/:id/revoke', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'iconSets.revoke');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    logger.debug('Revoking icon set', { iconSetId, userId: pgUser.id });

    const iconSetRepository = createIconSetRepository(options);

    // Check if already revoked
    const isAlreadyRevoked = await iconSetRepository.isRevoked(iconSetId);
    if (isAlreadyRevoked) {
      return c.json(
        {
          error: 'Icon set is already revoked',
          code: 'ALREADY_REVOKED',
        },
        400,
      );
    }

    const success = await iconSetRepository.revoke(pgUser.id, iconSetId);

    if (!success) {
      return c.json({ error: 'Icon set not found or not owned by user' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const revokedIconSet = await iconSetRepository.findById(iconSetId);
    if (revokedIconSet) {
      const event = createIconSetChangeEvent(
        'updated',
        iconSetId,
        revokedIconSet,
        user.uid,
        correlationId,
      );
      redisService.publish('data-changes', event).catch((err) => {
        logger.error('Failed to publish icon set revoked event', err);
      });
    }

    logger.info('Icon set revoked successfully', { iconSetId });
    return c.json({ message: 'Icon set revoked successfully' });
  } catch (error) {
    logger.error('Error revoking icon set', error);
    return c.json({ error: 'Failed to revoke icon set' }, 500);
  }
});

export default iconSetRoutes;
