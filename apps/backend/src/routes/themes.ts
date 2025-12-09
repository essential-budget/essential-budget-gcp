import { Hono } from 'hono';
import { createThemeRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import { z } from 'zod';
import {
  CreateThemeSchema,
  UpdateThemeSchema,
  THEME_LIMITS,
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

const themeRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
themeRoutes.use('*', authMiddleware);

// ============================================================================
// THEME CRUD
// ============================================================================

// GET /api/themes - Get all themes for the authenticated user
themeRoutes.get('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'themes.getAll');

  try {
    logger.debug('Fetching themes for user', { userId: user.uid });
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const themes = await themeRepository.findByUserId(pgUser.id);

    logger.info(`Found ${themes.length} themes`);
    return c.json({ themes });
  } catch (error) {
    logger.error('Failed to fetch themes', error);
    return c.json({ error: 'Failed to fetch themes' }, 500);
  }
});

// GET /api/themes/version - Get theme list version for caching
themeRoutes.get('/version', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const version = await themeRepository.getListVersion(pgUser.id);

    return c.json(version);
  } catch (error) {
    console.error('Error fetching theme list version:', error);
    return c.json({ error: 'Failed to fetch version' }, 500);
  }
});

// GET /api/themes/public - Search public themes
themeRoutes.get('/public', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const query = c.req.query('q');
    const sortBy = (c.req.query('sortBy') as 'popular' | 'copies' | 'likes' | 'recent') || 'popular';
    const limit = Math.min(parseInt(c.req.query('limit') || '20', 10), 100);
    const offset = parseInt(c.req.query('offset') || '0', 10);

    const themeRepository = createThemeRepository(options);
    const themes = await themeRepository.searchPublic(query, sortBy, limit, offset);

    return c.json({ themes });
  } catch (error) {
    console.error('Error searching public themes:', error);
    return c.json({ error: 'Failed to search themes' }, 500);
  }
});

// GET /api/themes/templates - Get pre-built theme templates
themeRoutes.get('/templates', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const themeRepository = createThemeRepository(options);
    const templates = await themeRepository.getTemplates();

    return c.json({ templates });
  } catch (error) {
    console.error('Error fetching theme templates:', error);
    return c.json({ error: 'Failed to fetch templates' }, 500);
  }
});

// GET /api/themes/:id - Get a specific theme
themeRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const theme = await themeRepository.findByIdForUser(pgUser.id, themeId);

    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    return c.json({ theme });
  } catch (error) {
    console.error('Error fetching theme:', error);
    return c.json({ error: 'Failed to fetch theme' }, 500);
  }
});

// GET /api/themes/:id/version - Get theme version for caching
themeRoutes.get('/:id/version', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const version = await themeRepository.getVersion(pgUser.id, themeId);

    if (!version) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    return c.json(version);
  } catch (error) {
    console.error('Error fetching theme version:', error);
    return c.json({ error: 'Failed to fetch version' }, 500);
  }
});

// POST /api/themes - Create a new theme
themeRoutes.post('/', jsonValidator(CreateThemeSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'themes.create');

  try {
    const validated = c.req.valid('json');
    logger.debug('Creating theme', { name: validated.nm });

    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);

    // Check theme limit
    const count = await themeRepository.countByUserId(pgUser.id);
    const limit = THEME_LIMITS.premium; // TODO: Check user subscription
    if (count >= limit) {
      return c.json({ error: `Theme limit reached (${limit})` }, 400);
    }

    const theme = await themeRepository.create(pgUser.id, validated);

    logger.info('Theme created successfully', { themeId: theme.id });
    return c.json({ theme }, 201);
  } catch (error) {
    logger.error('Failed to create theme', error);
    return c.json({ error: 'Failed to create theme' }, 500);
  }
});

// PUT /api/themes/:id - Update a theme
themeRoutes.put('/:id', jsonValidator(UpdateThemeSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const theme = await themeRepository.update(pgUser.id, themeId, validated);

    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    return c.json({ theme });
  } catch (error) {
    console.error('Error updating theme:', error);
    return c.json({ error: 'Failed to update theme' }, 500);
  }
});

// PATCH /api/themes/:id - Partially update a theme
themeRoutes.patch('/:id', jsonValidator(UpdateThemeSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const theme = await themeRepository.update(pgUser.id, themeId, validated);

    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    return c.json({ theme });
  } catch (error) {
    console.error('Error updating theme:', error);
    return c.json({ error: 'Failed to update theme' }, 500);
  }
});

// DELETE /api/themes/:id - Delete a theme
themeRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const deleted = await themeRepository.delete(pgUser.id, themeId);

    if (!deleted) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    return c.json({ message: 'Theme deleted successfully' });
  } catch (error) {
    console.error('Error deleting theme:', error);
    return c.json({ error: 'Failed to delete theme' }, 500);
  }
});

// ============================================================================
// COPY & LIKE
// ============================================================================

// POST /api/themes/:id/copy - Copy a public theme
themeRoutes.post('/:id/copy', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);

    // Check theme limit
    const count = await themeRepository.countByUserId(pgUser.id);
    const limit = THEME_LIMITS.premium; // TODO: Check user subscription
    if (count >= limit) {
      return c.json({ error: `Theme limit reached (${limit})` }, 400);
    }

    const newThemeId = await themeRepository.copyTheme(pgUser.id, themeId);

    return c.json({ themeId: newThemeId }, 201);
  } catch (error) {
    console.error('Error copying theme:', error);
    const message = error instanceof Error ? error.message : 'Failed to copy theme';
    return c.json({ error: message }, 400);
  }
});

// POST /api/themes/:id/like - Toggle like on a theme
themeRoutes.post('/:id/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);

    // Check current like status and toggle
    const isCurrentlyLiked = await themeRepository.hasLiked(pgUser.id, themeId);
    if (isCurrentlyLiked) {
      await themeRepository.unlikeTheme(pgUser.id, themeId);
    } else {
      await themeRepository.likeTheme(pgUser.id, themeId);
    }

    // Get updated like count from theme
    const theme = await themeRepository.findById(themeId);
    const likeCount = theme?.likeCnt ?? 0;

    return c.json({ isLiked: !isCurrentlyLiked, likeCount });
  } catch (error) {
    console.error('Error toggling like:', error);
    return c.json({ error: 'Failed to toggle like' }, 500);
  }
});

// DELETE /api/themes/:id/like - Unlike a theme
themeRoutes.delete('/:id/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    await themeRepository.unlikeTheme(pgUser.id, themeId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error unliking theme:', error);
    return c.json({ error: 'Failed to unlike theme' }, 500);
  }
});

// GET /api/themes/:id/liked - Check if user has liked a theme
themeRoutes.get('/:id/liked', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);
    const liked = await themeRepository.hasLiked(pgUser.id, themeId);

    return c.json({ liked });
  } catch (error) {
    console.error('Error checking like status:', error);
    return c.json({ error: 'Failed to check like status' }, 500);
  }
});

// ============================================================================
// BACKGROUNDS
// ============================================================================

const UploadBackgroundSchema = z.object({
  imageType: z.enum(['header', 'tab_bar']),
  variant: z.enum(['light', 'dark']),
  imageData: z.string().max(70000), // ~50KB base64
  description: z.string().max(500).optional(),
});

// POST /api/themes/:id/backgrounds - Upload a background image
themeRoutes.post('/:id/backgrounds', jsonValidator(UploadBackgroundSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const validated = c.req.valid('json');
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);

    // Verify ownership
    const theme = await themeRepository.findByIdForUser(pgUser.id, themeId);
    if (!theme || theme.userId !== pgUser.id) {
      return c.json({ error: 'Theme not found or not owned by user' }, 404);
    }

    await themeRepository.upsertBackground(themeId, validated.imageType, validated.variant, {
      imageData: validated.imageData,
      description: validated.description,
      isUploaded: true,
      status: 'generated',
    });

    return c.json({ success: true });
  } catch (error) {
    console.error('Error uploading background:', error);
    return c.json({ error: 'Failed to upload background' }, 500);
  }
});

// DELETE /api/themes/:id/backgrounds/:imageType/:variant - Delete a background
themeRoutes.delete('/:id/backgrounds/:imageType/:variant', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const imageType = c.req.param('imageType') as 'header' | 'tab_bar';
  const variant = c.req.param('variant') as 'light' | 'dark';
  const options = getRepositoryOptions(c);

  if (!['header', 'tab_bar'].includes(imageType) || !['light', 'dark'].includes(variant)) {
    return c.json({ error: 'Invalid image type or variant' }, 400);
  }

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

    const themeRepository = createThemeRepository(options);

    // Verify ownership
    const theme = await themeRepository.findByIdForUser(pgUser.id, themeId);
    if (!theme || theme.userId !== pgUser.id) {
      return c.json({ error: 'Theme not found or not owned by user' }, 404);
    }

    await themeRepository.deleteBackground(themeId, imageType, variant);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting background:', error);
    return c.json({ error: 'Failed to delete background' }, 500);
  }
});

export default themeRoutes;
