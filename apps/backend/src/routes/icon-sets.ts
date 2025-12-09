import { Hono } from 'hono';
import { createIconSetRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import {
  CreateIconSetSchema,
  UpdateIconSetSchema,
  CreateIconSchema,
  UpdateIconSchema,
  UploadIconSvgSchema,
  SaveAIGeneratedIconSchema,
  CreateIconOverrideSchema,
  PublishIconSetSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const query = c.req.query('q');
    const sortBy = (c.req.query('sortBy') as 'popular' | 'copies' | 'likes') || 'popular';

    const iconSetRepository = createIconSetRepository(options);
    const iconSets = await iconSetRepository.getForSelection(pgUser.id, query, sortBy);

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
    const query = c.req.query('q');
    const sortBy = (c.req.query('sortBy') as 'popular' | 'copies' | 'likes' | 'recent') || 'popular';
    const limit = Math.min(parseInt(c.req.query('limit') || '20', 10), 100);
    const offset = parseInt(c.req.query('offset') || '0', 10);

    const iconSetRepository = createIconSetRepository(options);
    const iconSets = await iconSetRepository.searchPublic(query, sortBy, limit, offset);

    return c.json({ iconSets });
  } catch (error) {
    console.error('Error searching public icon sets:', error);
    return c.json({ error: 'Failed to search icon sets' }, 500);
  }
});

// GET /api/icon-sets/:id - Get a specific icon set with icons
iconSetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);

    // Fetch icon set, effective icons, and version in parallel
    const [iconSet, icons, version] = await Promise.all([
      iconSetRepository.findByIdForUser(pgUser.id, iconSetId),
      iconSetRepository.getEffectiveIcons(pgUser.id, iconSetId),
      iconSetRepository.getVersion(pgUser.id, iconSetId),
    ]);

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json({
      iconSet,
      icons,
      version: version?.baseVer ?? 1,
    });
  } catch (error) {
    console.error('Error fetching icon set:', error);
    return c.json({ error: 'Failed to fetch icon set' }, 500);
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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const iconSet = await iconSetRepository.create(pgUser.id, validated);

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

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const iconSet = await iconSetRepository.update(pgUser.id, iconSetId, validated);

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json({ iconSet });
  } catch (error) {
    console.error('Error updating icon set:', error);
    return c.json({ error: 'Failed to update icon set' }, 500);
  }
});

// PATCH /api/icon-sets/:id - Partially update an icon set
iconSetRoutes.patch('/:id', jsonValidator(UpdateIconSetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const iconSet = await iconSetRepository.update(pgUser.id, iconSetId, validated);

    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json({ iconSet });
  } catch (error) {
    console.error('Error updating icon set:', error);
    return c.json({ error: 'Failed to update icon set' }, 500);
  }
});

// DELETE /api/icon-sets/:id - Delete an icon set
iconSetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const deleted = await iconSetRepository.delete(pgUser.id, iconSetId);

    if (!deleted) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    return c.json({ message: 'Icon set deleted successfully' });
  } catch (error) {
    console.error('Error deleting icon set:', error);
    return c.json({ error: 'Failed to delete icon set' }, 500);
  }
});

// ============================================================================
// ICON ITEMS
// ============================================================================

// GET /api/icon-sets/:id/icons - Get all icons in a set
iconSetRoutes.get('/:id/icons', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const iconSetRepository = createIconSetRepository(options);
    const icons = await iconSetRepository.findIconsBySetId(iconSetId);

    return c.json({ icons });
  } catch (error) {
    console.error('Error fetching icons:', error);
    return c.json({ error: 'Failed to fetch icons' }, 500);
  }
});

// GET /api/icon-sets/:id/effective-icons - Get effective icons (base + user overrides)
iconSetRoutes.get('/:id/effective-icons', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const icons = await iconSetRepository.getEffectiveIcons(pgUser.id, iconSetId);

    return c.json({ icons });
  } catch (error) {
    console.error('Error fetching effective icons:', error);
    return c.json({ error: 'Failed to fetch icons' }, 500);
  }
});

// POST /api/icon-sets/:id/icons - Create an icon in a set
iconSetRoutes.post('/:id/icons', jsonValidator(CreateIconSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const icon = await iconSetRepository.createIcon(pgUser.id, iconSetId, validated);

    return c.json(icon, 201);
  } catch (error) {
    console.error('Error creating icon:', error);
    const message = error instanceof Error ? error.message : 'Failed to create icon';
    return c.json({ error: message }, 400);
  }
});

// PUT /api/icon-sets/:setId/icons/:iconKey - Update an icon by key
iconSetRoutes.put('/:setId/icons/:iconKey', jsonValidator(UpdateIconSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const setId = c.req.param('setId');
  const iconKey = c.req.param('iconKey');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const icon = await iconSetRepository.updateIconByKey(pgUser.id, setId, iconKey, validated);

    if (!icon) {
      return c.json({ error: 'Icon not found' }, 404);
    }

    return c.json({ icon });
  } catch (error) {
    console.error('Error updating icon:', error);
    const message = error instanceof Error ? error.message : 'Failed to update icon';
    return c.json({ error: message }, 400);
  }
});

// POST /api/icon-sets/:setId/icons/:iconKey/upload - Upload SVG for an icon by key
iconSetRoutes.post('/:setId/icons/:iconKey/upload', jsonValidator(UploadIconSvgSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const setId = c.req.param('setId');
  const iconKey = c.req.param('iconKey');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const icon = await iconSetRepository.updateIconByKey(pgUser.id, setId, iconKey, {
      svg: validated.svg,
    });

    if (!icon) {
      return c.json({ error: 'Icon not found' }, 404);
    }

    return c.json({ icon });
  } catch (error) {
    console.error('Error uploading SVG:', error);
    const message = error instanceof Error ? error.message : 'Failed to upload SVG';
    return c.json({ error: message }, 400);
  }
});

// POST /api/icon-sets/:setId/icons/:iconKey/ai-generated - Save AI-generated icon with moderation data
iconSetRoutes.post('/:setId/icons/:iconKey/ai-generated', jsonValidator(SaveAIGeneratedIconSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const setId = c.req.param('setId');
  const iconKey = c.req.param('iconKey');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'iconSets.saveAIGenerated');

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    logger.debug('Saving AI-generated icon', { setId, iconKey });

    const iconSetRepository = createIconSetRepository(options);

    // Verify ownership
    const iconSet = await iconSetRepository.findByIdForUser(pgUser.id, setId);
    if (!iconSet || iconSet.creatorId !== pgUser.id) {
      return c.json({ error: 'Icon set not found or not owned by user' }, 404);
    }

    // Save using upsert with all moderation data
    const icon = await iconSetRepository.upsertIcon(setId, {
      key: iconKey,
      nm: validated.nm,
      desc: validated.desc,
      svg: validated.svg,
      source: 'ai-generated',
      status: 'generated',
      textModeratedAt: validated.textModeratedAt ? new Date(validated.textModeratedAt) : undefined,
      moderatedAt: validated.moderatedAt ? new Date(validated.moderatedAt) : undefined,
      moderatedAiPrompt: validated.moderatedAiPrompt,
    });

    logger.info('AI-generated icon saved', { setId, iconKey, hasModeration: !!validated.moderatedAt });

    return c.json({ icon });
  } catch (error) {
    logger.error('Error saving AI-generated icon', error);
    const message = error instanceof Error ? error.message : 'Failed to save AI-generated icon';
    return c.json({ error: message }, 400);
  }
});

// DELETE /api/icon-sets/:setId/icons/:iconKey - Delete an icon by key
iconSetRoutes.delete('/:setId/icons/:iconKey', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const setId = c.req.param('setId');
  const iconKey = c.req.param('iconKey');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const deleted = await iconSetRepository.deleteIconByKey(pgUser.id, setId, iconKey);

    if (!deleted) {
      return c.json({ error: 'Icon not found' }, 404);
    }

    return c.json({ message: 'Icon deleted successfully' });
  } catch (error) {
    console.error('Error deleting icon:', error);
    const message = error instanceof Error ? error.message : 'Failed to delete icon';
    return c.json({ error: message }, 400);
  }
});

// ============================================================================
// USER OVERRIDES
// ============================================================================

// GET /api/icon-sets/:id/overrides - Get user's overrides for an icon set
iconSetRoutes.get('/:id/overrides', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const overrides = await iconSetRepository.findOverridesBySetId(pgUser.id, iconSetId);

    return c.json({ overrides });
  } catch (error) {
    console.error('Error fetching overrides:', error);
    return c.json({ error: 'Failed to fetch overrides' }, 500);
  }
});

// POST /api/icon-sets/:id/overrides - Create or update an override
iconSetRoutes.post('/:id/overrides', jsonValidator(CreateIconOverrideSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const override = await iconSetRepository.upsertOverride(pgUser.id, iconSetId, validated);

    return c.json(override, 201);
  } catch (error) {
    console.error('Error creating override:', error);
    return c.json({ error: 'Failed to create override' }, 500);
  }
});

// DELETE /api/icon-sets/:setId/overrides/:overrideId - Delete an override
iconSetRoutes.delete('/:setId/overrides/:overrideId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const overrideId = c.req.param('overrideId');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const deleted = await iconSetRepository.deleteOverride(pgUser.id, overrideId);

    if (!deleted) {
      return c.json({ error: 'Override not found' }, 404);
    }

    return c.json({ message: 'Override deleted successfully' });
  } catch (error) {
    console.error('Error deleting override:', error);
    return c.json({ error: 'Failed to delete override' }, 500);
  }
});

// POST /api/icon-sets/:id/icons/:iconId/hide - Hide an icon
iconSetRoutes.post('/:id/icons/:iconId/hide', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const iconId = c.req.param('iconId');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    // Get the icon to get its key
    const iconSetRepository = createIconSetRepository(options);
    const icons = await iconSetRepository.findIconsBySetId(iconSetId);
    const icon = icons.find(i => i.id === iconId);

    if (!icon) {
      return c.json({ error: 'Icon not found' }, 404);
    }

    await iconSetRepository.hideIcon(pgUser.id, iconSetId, iconId, icon.key);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error hiding icon:', error);
    return c.json({ error: 'Failed to hide icon' }, 500);
  }
});

// POST /api/icon-sets/:id/icons/:iconId/unhide - Unhide an icon
iconSetRoutes.post('/:id/icons/:iconId/unhide', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const iconId = c.req.param('iconId');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.unhideIcon(pgUser.id, iconSetId, iconId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error unhiding icon:', error);
    return c.json({ error: 'Failed to unhide icon' }, 500);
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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const liked = await iconSetRepository.hasLiked(pgUser.id, iconSetId);

    return c.json({ liked });
  } catch (error) {
    console.error('Error checking like status:', error);
    return c.json({ error: 'Failed to check like status' }, 500);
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
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    await iconSetRepository.useIconSet(pgUser.id, iconSetId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error using icon set:', error);
    return c.json({ error: 'Failed to use icon set' }, 500);
  }
});

// POST /api/icon-sets/:id/publish - Publish a customized icon set
iconSetRoutes.post('/:id/publish', jsonValidator(PublishIconSetSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const iconSetRepository = createIconSetRepository(options);
    const newIconSetId = await iconSetRepository.publishIconSet(pgUser.id, iconSetId, validated.nm);

    return c.json({ iconSetId: newIconSetId }, 201);
  } catch (error) {
    console.error('Error publishing icon set:', error);
    return c.json({ error: 'Failed to publish icon set' }, 500);
  }
});

export default iconSetRoutes;
