import { Hono } from 'hono';
import { createIconSetRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import {
  CreateIconSchema,
  UpdateIconSchema,
  SaveAIGeneratedIconSchema,
  CreateIconOverrideSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { consumeGeneratedIcon } from '../services/icon-generation-cache';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { TraceLogger } from '../utils/logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';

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

const iconSetIconsRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
iconSetIconsRoutes.use('*', authMiddleware);

// ============================================================================
// ICON ITEMS
// ============================================================================

// GET /api/icon-sets/:id/icons - Get all icons in a set
iconSetIconsRoutes.get('/:id/icons', async (c) => {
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

    // Verify user has access to this icon set
    const iconSet = await iconSetRepository.findByIdForUser(
      pgUser.id,
      iconSetId,
    );
    if (!iconSet) {
      return c.json({ error: 'Icon set not found' }, 404);
    }

    const icons = await iconSetRepository.findIconsBySetId(iconSetId);

    return c.json({ icons });
  } catch (error) {
    console.error('Error fetching icons:', error);
    return c.json({ error: 'Failed to fetch icons' }, 500);
  }
});

// GET /api/icon-sets/:id/effective-icons - Get effective icons (base + user overrides)
iconSetIconsRoutes.get('/:id/effective-icons', async (c) => {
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
    const icons = await iconSetRepository.getEffectiveIcons(
      pgUser.id,
      iconSetId,
    );

    return c.json({ icons });
  } catch (error) {
    console.error('Error fetching effective icons:', error);
    return c.json({ error: 'Failed to fetch icons' }, 500);
  }
});

// POST /api/icon-sets/:id/icons - Create an icon in a set
iconSetIconsRoutes.post(
  '/:id/icons',
  jsonValidator(CreateIconSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const iconSetId = c.req.param('id');
    const options = getRepositoryOptions(c);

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

      // Check if icon set is revoked (can't add icons to revoked sets)
      const isRevoked = await iconSetRepository.isRevoked(iconSetId);
      if (isRevoked) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }

      const icon = await iconSetRepository.createIcon(
        pgUser.id,
        iconSetId,
        validated,
      );

      return c.json(icon, 201);
    } catch (error) {
      console.error('Error creating icon:', error);
      if (isRevocationError(error)) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }
      return c.json({ error: 'Failed to create icon' }, 500);
    }
  },
);

// PUT /api/icon-sets/:setId/icons/:iconKey - Update an icon by key
iconSetIconsRoutes.put(
  '/:setId/icons/:iconKey',
  jsonValidator(UpdateIconSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const setId = c.req.param('setId');
    const iconKey = c.req.param('iconKey');
    const options = getRepositoryOptions(c);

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

      // Check if icon set is revoked (can't edit icons in revoked sets)
      const isRevoked = await iconSetRepository.isRevoked(setId);
      if (isRevoked) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }

      // The SVG (if changing the image) is read from the server-side generation
      // cache via generationId — never accepted from the request body.
      let svg: string | undefined;
      if (validated.generationId) {
        const cached = await consumeGeneratedIcon(
          pgUser.id,
          validated.generationId,
        );
        if (!cached) {
          return c.json(
            {
              error: 'Generation expired, please regenerate',
              code: 'GENERATION_EXPIRED',
            },
            410,
          );
        }
        svg = cached.svg;
      }

      const icon = await iconSetRepository.updateIconByKey(
        pgUser.id,
        setId,
        iconKey,
        {
          nm: validated.nm,
          desc: validated.desc,
          cat: validated.cat,
          tags: validated.tags,
          ...(svg !== undefined && { svg }),
        },
      );

      if (!icon) {
        return c.json({ error: 'Icon not found' }, 404);
      }

      return c.json({ icon });
    } catch (error) {
      console.error('Error updating icon:', error);
      if (isRevocationError(error)) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }
      return c.json({ error: 'Failed to update icon' }, 500);
    }
  },
);

// POST /api/icon-sets/:setId/icons/:iconKey/ai-generated - Save AI-generated icon with moderation data
iconSetIconsRoutes.post(
  '/:setId/icons/:iconKey/ai-generated',
  jsonValidator(SaveAIGeneratedIconSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const setId = c.req.param('setId');
    const iconKey = c.req.param('iconKey');
    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(
      correlationId,
      'iconSets.saveAIGenerated',
    );

    // Validate the route-param key against the same PascalCase charset as the
    // normal create path. This upsert can CREATE a row with an arbitrary key, so
    // the route param is the M4 attack surface the create schema already closes.
    const keyCheck = CreateIconSchema.shape.key.safeParse(iconKey);
    if (!keyCheck.success) {
      return c.json(
        { error: 'Invalid icon key', code: 'INVALID_ICON_KEY' },
        400,
      );
    }

    try {
      const validated = c.req.valid('json');
      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      logger.debug('Saving AI-generated icon', { setId, iconKey });

      const iconSetRepository = createIconSetRepository(options);

      // Check if icon set is revoked (can't add AI-generated icons to revoked sets)
      const isRevoked = await iconSetRepository.isRevoked(setId);
      if (isRevoked) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }

      // Verify ownership
      const iconSet = await iconSetRepository.findByIdForUser(pgUser.id, setId);
      if (!iconSet || iconSet.creatorId !== pgUser.id) {
        return c.json(
          { error: 'Icon set not found or not owned by user' },
          404,
        );
      }

      // The SVG and moderation result come from the server-side generation cache
      // (keyed by generationId, scoped to this user) — never from the request body.
      const cached = await consumeGeneratedIcon(
        pgUser.id,
        validated.generationId,
      );
      if (!cached) {
        return c.json(
          {
            error: 'Generation expired, please regenerate',
            code: 'GENERATION_EXPIRED',
          },
          410,
        );
      }

      // Save using upsert with server-held SVG + moderation and user-edited metadata
      const icon = await iconSetRepository.upsertIcon(setId, {
        key: iconKey,
        nm: validated.nm,
        desc: validated.desc,
        svg: cached.svg,
        status: 'generated',
        textModeratedAt: cached.textModeratedAt
          ? new Date(cached.textModeratedAt)
          : undefined,
        moderatedAt: cached.moderatedAt
          ? new Date(cached.moderatedAt)
          : undefined,
        moderatedAiPrompt: cached.moderatedAiPrompt,
        category: validated.category,
        tags: validated.tags,
        expandedDescription: cached.expandedDescription,
      });

      logger.info('AI-generated icon saved', {
        setId,
        iconKey,
        hasModeration: !!cached.moderatedAt,
        category: validated.category,
      });

      return c.json({ icon });
    } catch (error) {
      logger.error('Error saving AI-generated icon', error);
      if (isRevocationError(error)) {
        return c.json(
          {
            error: 'Icon set is revoked and cannot be modified',
            code: 'ICON_SET_REVOKED',
          },
          403,
        );
      }
      return c.json({ error: 'Failed to save AI-generated icon' }, 500);
    }
  },
);

// DELETE /api/icon-sets/:setId/icons/:iconKey - Delete an icon by key
iconSetIconsRoutes.delete('/:setId/icons/:iconKey', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const setId = c.req.param('setId');
  const iconKey = c.req.param('iconKey');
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

    // Check if icon set is revoked (can't delete icons from revoked sets)
    const isRevoked = await iconSetRepository.isRevoked(setId);
    if (isRevoked) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be modified',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }

    const deleted = await iconSetRepository.deleteIconByKey(
      pgUser.id,
      setId,
      iconKey,
    );

    if (!deleted) {
      return c.json({ error: 'Icon not found' }, 404);
    }

    return c.json({ message: 'Icon deleted successfully' });
  } catch (error) {
    console.error('Error deleting icon:', error);
    if (isRevocationError(error)) {
      return c.json(
        {
          error: 'Icon set is revoked and cannot be modified',
          code: 'ICON_SET_REVOKED',
        },
        403,
      );
    }
    return c.json({ error: 'Failed to delete icon' }, 500);
  }
});

// ============================================================================
// USER OVERRIDES
// ============================================================================

// GET /api/icon-sets/:id/overrides - Get user's overrides for an icon set
iconSetIconsRoutes.get('/:id/overrides', async (c) => {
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
    const overrides = await iconSetRepository.findOverridesBySetId(
      pgUser.id,
      iconSetId,
    );

    return c.json({ overrides });
  } catch (error) {
    console.error('Error fetching overrides:', error);
    return c.json({ error: 'Failed to fetch overrides' }, 500);
  }
});

// POST /api/icon-sets/:id/overrides - Create or update an override
iconSetIconsRoutes.post(
  '/:id/overrides',
  jsonValidator(CreateIconOverrideSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const iconSetId = c.req.param('id');
    const options = getRepositoryOptions(c);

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
      const override = await iconSetRepository.upsertOverride(
        pgUser.id,
        iconSetId,
        validated,
      );

      return c.json(override, 201);
    } catch (error) {
      console.error('Error creating override:', error);
      return c.json({ error: 'Failed to create override' }, 500);
    }
  },
);

// DELETE /api/icon-sets/:setId/overrides/:overrideId - Delete an override
iconSetIconsRoutes.delete('/:setId/overrides/:overrideId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const overrideId = c.req.param('overrideId');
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
    const deleted = await iconSetRepository.deleteOverride(
      pgUser.id,
      overrideId,
    );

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
iconSetIconsRoutes.post('/:id/icons/:iconId/hide', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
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

    // Get the icon to get its key
    const iconSetRepository = createIconSetRepository(options);
    const icons = await iconSetRepository.findIconsBySetId(iconSetId);
    const icon = icons.find((i) => i.id === iconId);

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
iconSetIconsRoutes.post('/:id/icons/:iconId/unhide', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const iconSetId = c.req.param('id');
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
    await iconSetRepository.unhideIcon(pgUser.id, iconSetId, iconId);

    return c.json({ success: true });
  } catch (error) {
    console.error('Error unhiding icon:', error);
    return c.json({ error: 'Failed to unhide icon' }, 500);
  }
});

export default iconSetIconsRoutes;
