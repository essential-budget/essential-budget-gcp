import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  createThemeRepository,
  createGoogleFontsRepository,
  createAIUsageRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import {
  CreateThemeSchema,
  UpdateThemeSchema,
  THEME_LIMITS,
  TimePeriodSchema,
  DEFAULT_TIME_PERIOD,
  type ThemeData,
  type TimePeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { RepositoryOptions } from '../repositories/base.repository';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';
import { redisService } from '../services/redis';
import { createThemeChangeEvent } from '../types/events';
import { getContentModerationProvider } from '../lib/ai-providers/content-moderation.provider';
import themeDownloadRoutes from './theme-download.routes';

/**
 * Check if an error is a revocation error (item is revoked and cannot be modified)
 */
function isRevocationError(error: unknown): boolean {
  return (
    error instanceof Error && error.message.toLowerCase().includes('revoked')
  );
}

/**
 * Validate font names in theme data against the Google Fonts cache.
 * Returns null if all fonts are valid, or an error message if any are invalid.
 */
async function validateThemeFonts(
  themeData: ThemeData,
  options: RepositoryOptions,
): Promise<string | null> {
  // Collect all font names from theme data
  const fontNames = new Set<string>();
  fontNames.add(themeData.light.typography.heading);
  fontNames.add(themeData.light.typography.body);
  fontNames.add(themeData.dark.typography.heading);
  fontNames.add(themeData.dark.typography.body);

  const googleFontsRepo = createGoogleFontsRepository(options);

  // Check if cache is populated
  const fontCount = await googleFontsRepo.getFontCount();
  if (fontCount === 0) {
    // Cache not yet populated - skip validation (allow any font)
    return null;
  }

  // Validate all fonts
  const validationResult = await googleFontsRepo.validateFonts([...fontNames]);

  const invalidFonts = Object.entries(validationResult)
    .filter(([, isValid]) => !isValid)
    .map(([font]) => font);

  if (invalidFonts.length > 0) {
    return `Invalid font(s): ${invalidFonts.join(', ')}. Use valid Google Font names or system fonts (system-ui, Georgia, monospace, serif, sans-serif, cursive, fantasy).`;
  }

  return null;
}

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

// Mount sub-routes
themeRoutes.route('/', themeDownloadRoutes);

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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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
    const sortBy =
      (c.req.query('sortBy') as 'popular' | 'likes' | 'recent') || 'popular';
    const limit = Math.min(parseInt(c.req.query('limit') || '20', 10), 100);
    const offset = parseInt(c.req.query('offset') || '0', 10);
    const bookmarkedOnly = c.req.query('bookmarkedOnly') === 'true';

    // Get the user's PostgreSQL ID for checking likes and bookmarks
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    // Single optimized query returns both themes and total count
    const { themes, totalCount } = await themeRepository.searchPublic(
      pgUser.id,
      query,
      sortBy,
      limit,
      offset,
      bookmarkedOnly,
    );

    return c.json({ themes, totalCount });
  } catch (error) {
    console.error('Error searching public themes:', error);
    return c.json({ error: 'Failed to search themes' }, 500);
  }
});

// ============================================================================
// DISCOVER (Featured Content) - MUST be before /:id routes
// ============================================================================

// GET /api/themes/discover - Get top-liked themes for Discover page
// Query params: period (day|week|month|year), limit
themeRoutes.get('/discover', async (c) => {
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

    const themeRepository = createThemeRepository(options);
    const themes = await themeRepository.getTopThemes(pgUser.id, period, limit);

    return c.json({ themes });
  } catch (error) {
    console.error('Error fetching top themes:', error);
    return c.json({ error: 'Failed to fetch top themes' }, 500);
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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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

// POST /api/themes/:id/download - Track theme download and increment counter
themeRoutes.post('/:id/download', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'themes.download');

  try {
    const timezone = c.req.header('X-Timezone');
    await ensurePostgresUser(user.uid, user.email, options, timezone);

    logger.debug('Tracking theme download', { themeId });

    const themeRepository = createThemeRepository(options);
    const downloadCount = await themeRepository.incrementDownloadCount(themeId);

    logger.info('Theme download tracked', { themeId, downloadCount });

    return c.json({ success: true, downloadCount });
  } catch (error) {
    logger.error('Error tracking theme download', error);
    return c.json({ error: 'Failed to track download' }, 500);
  }
});

// POST /api/themes - Create a new theme
// Limit body size to 10KB to prevent abuse
themeRoutes.post(
  '/',
  bodyLimit({ maxSize: 10 * 1024 }),
  jsonValidator(CreateThemeSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'themes.create');

    try {
      const validated = c.req.valid('json');
      logger.debug('Creating theme', { name: validated.nm });

      // Validate font names against Google Fonts cache
      const fontError = await validateThemeFonts(validated.data, options);
      if (fontError) {
        return c.json({ error: fontError, code: 'INVALID_FONT' }, 400);
      }

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      const themeRepository = createThemeRepository(options);

      // Check theme limit
      const count = await themeRepository.countByUserId(pgUser.id);
      const limit = THEME_LIMITS.premium; // TODO: Check user subscription
      if (count >= limit) {
        return c.json({ error: `Theme limit reached (${limit})` }, 400);
      }

      const theme = await themeRepository.create(pgUser.id, validated);

      // Publish SSE event for real-time sync
      const event = createThemeChangeEvent(
        'created',
        theme.id,
        theme,
        user.uid,
        correlationId,
      );
      redisService.publish('data-changes', event).catch((err) => {
        logger.error('Failed to publish theme created event', err);
      });

      logger.info('Theme created successfully', { themeId: theme.id });
      return c.json({ theme }, 201);
    } catch (error) {
      logger.error('Failed to create theme', error);
      return c.json({ error: 'Failed to create theme' }, 500);
    }
  },
);

// Theme publish rate limiting
// Rate limited: 10/min at Cloud Armor, 50/month per user at backend
const THEME_PUBLISH_MONTHLY_LIMIT = 50;

// PUT /api/themes/:id - Update a theme
themeRoutes.put('/:id', jsonValidator(UpdateThemeSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);

  try {
    const validated = c.req.valid('json');

    // Validate font names if theme data is being updated
    if (validated.data) {
      const fontError = await validateThemeFonts(validated.data, options);
      if (fontError) {
        return c.json({ error: fontError, code: 'INVALID_FONT' }, 400);
      }
    }

    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);

    // Check if theme is revoked (can't edit revoked themes, but CAN publish)
    const isRevoked = await themeRepository.isRevoked(themeId);
    if (isRevoked) {
      // Allow publishing a revoked theme (only pub field, nothing else)
      const isPublishOnly =
        validated.pub === true &&
        validated.nm === undefined &&
        validated.desc === undefined &&
        validated.data === undefined;

      if (!isPublishOnly) {
        return c.json(
          {
            error: 'Theme is revoked and cannot be edited',
            code: 'THEME_REVOKED',
          },
          403,
        );
      }
    }

    // If publishing (setting pub to true), run content moderation
    if (validated.pub === true) {
      const currentTheme = await themeRepository.findByIdForUser(
        pgUser.id,
        themeId,
      );
      if (!currentTheme) {
        return c.json({ error: 'Theme not found' }, 404);
      }

      // Only moderate if theme wasn't already public
      if (!currentTheme.pub) {
        // Check monthly publish limit before calling moderation API
        const aiUsageRepo = createAIUsageRepository();
        const monthlyCount = await aiUsageRepo.countMonthlyRequestsByEndpoint(
          pgUser.id,
          'themes.publish.moderation',
        );

        if (monthlyCount >= THEME_PUBLISH_MONTHLY_LIMIT) {
          console.warn('[Theme] Monthly publish limit exceeded:', {
            userId: pgUser.id,
            monthlyCount,
            limit: THEME_PUBLISH_MONTHLY_LIMIT,
          });
          return c.json(
            {
              error: `You have reached the monthly limit of ${THEME_PUBLISH_MONTHLY_LIMIT} theme publications. Please try again next month.`,
              code: 'THEME_PUBLISH_MONTHLY_LIMIT_EXCEEDED',
            },
            429,
          );
        }

        const textParts: string[] = [];
        // Use new name if provided, otherwise current name
        textParts.push(`Theme Name: ${validated.nm || currentTheme.nm}`);
        // Use new description if provided, otherwise current description
        if (validated.desc || currentTheme.desc) {
          textParts.push(`Description: ${validated.desc || currentTheme.desc}`);
        }

        const combinedText = textParts.join('\n');
        const moderationProvider = getContentModerationProvider();
        const moderationResult =
          await moderationProvider.moderateText(combinedText);

        // Log moderation usage (free - does not count toward AI credits limit)
        if (moderationResult.usage) {
          await aiUsageRepo.recordUsage({
            userId: pgUser.id,
            endpoint: 'themes.publish.moderation',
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
              themeId,
              approved: moderationResult.approved,
              flaggedCategories: moderationResult.flaggedCategories,
            },
          });
        }

        if (!moderationResult.approved) {
          console.warn('[Theme] Moderation rejected theme publish:', {
            themeId,
            reason: moderationResult.rejectionReason,
            categories: moderationResult.flaggedCategories,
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
      }
    }

    const theme = await themeRepository.update(pgUser.id, themeId, validated);

    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const event = createThemeChangeEvent(
      'updated',
      theme.id,
      theme,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish theme updated event:', err);
    });

    return c.json({ theme });
  } catch (error) {
    console.error('Error updating theme:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Theme is revoked and cannot be edited',
          code: 'THEME_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to update theme' }, 500);
  }
});

// PATCH /api/themes/:id - Partially update a theme
themeRoutes.patch('/:id', jsonValidator(UpdateThemeSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);

  try {
    const validated = c.req.valid('json');

    // Validate font names if theme data is being updated
    if (validated.data) {
      const fontError = await validateThemeFonts(validated.data, options);
      if (fontError) {
        return c.json({ error: fontError, code: 'INVALID_FONT' }, 400);
      }
    }

    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);

    // Check if theme is revoked (can't edit revoked themes, but CAN publish)
    const isRevoked = await themeRepository.isRevoked(themeId);
    if (isRevoked) {
      // Allow publishing a revoked theme (only pub field, nothing else)
      const isPublishOnly =
        validated.pub === true &&
        validated.nm === undefined &&
        validated.desc === undefined &&
        validated.data === undefined;

      if (!isPublishOnly) {
        return c.json(
          {
            error: 'Theme is revoked and cannot be edited',
            code: 'THEME_REVOKED',
          },
          403,
        );
      }
    }

    // If publishing (setting pub to true), run content moderation
    if (validated.pub === true) {
      const currentTheme = await themeRepository.findByIdForUser(
        pgUser.id,
        themeId,
      );
      if (!currentTheme) {
        return c.json({ error: 'Theme not found' }, 404);
      }

      // Only moderate if theme wasn't already public
      if (!currentTheme.pub) {
        // Check monthly publish limit before calling moderation API
        const aiUsageRepo = createAIUsageRepository();
        const monthlyCount = await aiUsageRepo.countMonthlyRequestsByEndpoint(
          pgUser.id,
          'themes.publish.moderation',
        );

        if (monthlyCount >= THEME_PUBLISH_MONTHLY_LIMIT) {
          console.warn('[Theme] Monthly publish limit exceeded:', {
            userId: pgUser.id,
            monthlyCount,
            limit: THEME_PUBLISH_MONTHLY_LIMIT,
          });
          return c.json(
            {
              error: `You have reached the monthly limit of ${THEME_PUBLISH_MONTHLY_LIMIT} theme publications. Please try again next month.`,
              code: 'THEME_PUBLISH_MONTHLY_LIMIT_EXCEEDED',
            },
            429,
          );
        }

        const textParts: string[] = [];
        // Use new name if provided, otherwise current name
        textParts.push(`Theme Name: ${validated.nm || currentTheme.nm}`);
        // Use new description if provided, otherwise current description
        if (validated.desc || currentTheme.desc) {
          textParts.push(`Description: ${validated.desc || currentTheme.desc}`);
        }

        const combinedText = textParts.join('\n');
        const moderationProvider = getContentModerationProvider();
        const moderationResult =
          await moderationProvider.moderateText(combinedText);

        // Log moderation usage (free - does not count toward AI credits limit)
        if (moderationResult.usage) {
          await aiUsageRepo.recordUsage({
            userId: pgUser.id,
            endpoint: 'themes.publish.moderation',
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
              themeId,
              approved: moderationResult.approved,
              flaggedCategories: moderationResult.flaggedCategories,
            },
          });
        }

        if (!moderationResult.approved) {
          console.warn('[Theme] Moderation rejected theme publish:', {
            themeId,
            reason: moderationResult.rejectionReason,
            categories: moderationResult.flaggedCategories,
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
      }
    }

    const theme = await themeRepository.update(pgUser.id, themeId, validated);

    if (!theme) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const event = createThemeChangeEvent(
      'updated',
      theme.id,
      theme,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish theme updated event:', err);
    });

    return c.json({ theme });
  } catch (error) {
    console.error('Error updating theme:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Theme is revoked and cannot be edited',
          code: 'THEME_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to update theme' }, 500);
  }
});

// DELETE /api/themes/:id - Delete a theme
// Returns 409 with usage details if in use, unless force=true is provided
themeRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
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

    const themeRepository = createThemeRepository(options);

    // Check if theme is revoked (can't delete revoked themes)
    const isRevoked = await themeRepository.isRevoked(themeId);
    if (isRevoked) {
      return c.json(
        {
          error: 'Theme is revoked and cannot be deleted',
          code: 'THEME_REVOKED',
        },
        403,
      );
    }

    // If not forcing, check usage first
    if (!force) {
      const usage = await themeRepository.getUsage(pgUser.id, themeId);
      if (usage.totalBudgets > 0) {
        return c.json(
          {
            error: 'Theme is in use by budgets',
            code: 'THEME_IN_USE',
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

    const deleted = await themeRepository.delete(pgUser.id, themeId);

    if (!deleted) {
      return c.json({ error: 'Theme not found' }, 404);
    }

    // Publish SSE event for real-time sync
    const event = createThemeChangeEvent(
      'deleted',
      themeId,
      null,
      user.uid,
      correlationId,
    );
    redisService.publish('data-changes', event).catch((err) => {
      console.error('Failed to publish theme deleted event:', err);
    });

    return c.json({ message: 'Theme deleted successfully' });
  } catch (error) {
    console.error('Error deleting theme:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Theme is revoked and cannot be deleted',
          code: 'THEME_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to delete theme' }, 500);
  }
});

// ============================================================================
// LIKE
// ============================================================================

// POST /api/themes/:id/like - Toggle like on a theme
themeRoutes.post('/:id/like', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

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
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    const liked = await themeRepository.hasLiked(pgUser.id, themeId);

    return c.json({ liked });
  } catch (error) {
    console.error('Error checking like status:', error);
    return c.json({ error: 'Failed to check like status' }, 500);
  }
});

// ============================================================================
// BOOKMARK
// ============================================================================

// POST /api/themes/:id/bookmark - Toggle bookmark on a theme
themeRoutes.post('/:id/bookmark', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);

    // Check current bookmark status and toggle
    const isCurrentlyBookmarked = await themeRepository.hasBookmarked(
      pgUser.id,
      themeId,
    );
    if (isCurrentlyBookmarked) {
      await themeRepository.unbookmarkTheme(pgUser.id, themeId);
    } else {
      await themeRepository.bookmarkTheme(pgUser.id, themeId);
    }

    return c.json({ isBookmarked: !isCurrentlyBookmarked });
  } catch (error) {
    console.error('Error toggling bookmark:', error);
    return c.json({ error: 'Failed to toggle bookmark' }, 500);
  }
});

// DELETE /api/themes/:id/bookmark - Remove bookmark from a theme
themeRoutes.delete('/:id/bookmark', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    await themeRepository.unbookmarkTheme(pgUser.id, themeId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error removing bookmark:', error);
    return c.json({ error: 'Failed to remove bookmark' }, 500);
  }
});

// GET /api/themes/:id/bookmarked - Check if user has bookmarked a theme
themeRoutes.get('/:id/bookmarked', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    const bookmarked = await themeRepository.hasBookmarked(pgUser.id, themeId);

    return c.json({ bookmarked });
  } catch (error) {
    console.error('Error checking bookmark status:', error);
    return c.json({ error: 'Failed to check bookmark status' }, 500);
  }
});

// ============================================================================
// LIFECYCLE MANAGEMENT
// ============================================================================

// GET /api/themes/:id/usage - Get usage information for a theme
themeRoutes.get('/:id/usage', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    const themeRepository = createThemeRepository(options);
    const usage = await themeRepository.getUsage(pgUser.id, themeId);

    return c.json({ usage });
  } catch (error) {
    console.error('Error fetching theme usage:', error);
    return c.json({ error: 'Failed to fetch theme usage' }, 500);
  }
});

// POST /api/themes/:id/revoke - Revoke theme permissions (owner becomes read-only)
themeRoutes.post('/:id/revoke', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const themeId = c.req.param('id');
  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'themes.revoke');

  try {
    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    logger.debug('Revoking theme', { themeId, userId: pgUser.id });

    const themeRepository = createThemeRepository(options);

    // Check if already revoked
    const isAlreadyRevoked = await themeRepository.isRevoked(themeId);
    if (isAlreadyRevoked) {
      return c.json(
        {
          error: 'Theme is already revoked',
          code: 'ALREADY_REVOKED',
        },
        400,
      );
    }

    const success = await themeRepository.revoke(pgUser.id, themeId);

    if (!success) {
      return c.json({ error: 'Theme not found or not owned by user' }, 404);
    }

    // Publish SSE event for real-time sync (owner only)
    const revokedTheme = await themeRepository.findById(themeId);
    if (revokedTheme) {
      const event = createThemeChangeEvent(
        'updated',
        themeId,
        revokedTheme,
        user.uid,
        correlationId,
      );
      redisService.publish('data-changes', event).catch((err) => {
        logger.error('Failed to publish theme revoked event', err);
      });
    }

    logger.info('Theme revoked successfully', { themeId });
    return c.json({ message: 'Theme revoked successfully' });
  } catch (error) {
    logger.error('Error revoking theme', error);
    return c.json({ error: 'Failed to revoke theme' }, 500);
  }
});

export default themeRoutes;
