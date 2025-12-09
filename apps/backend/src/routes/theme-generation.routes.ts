/**
 * Theme Generation Routes
 *
 * Premium endpoints for AI-powered theme and icon generation.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { jsonValidator } from '../utils/validation-helpers';
import { authMiddleware } from '../middleware/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { ensurePostgresUser } from '../utils/user-helpers';
import {
  createThemeRepository,
  createIconSetRepository,
} from '../repositories';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { generateThemeColors } from '../services/theme-colors.service';
import {
  generateSingleIcon,
  generateIconBatch,
  getFallbackIcon,
  type IconGenerationStep,
} from '../services/icon-generation.service';
import {
  generateBackgroundImage,
  generateAllBackgrounds,
} from '../services/background-generation.service';
import { TraceLogger } from '../utils/logger';
import { LINE_THICKNESS_VALUES } from '@my-eb-app/shared/schemas/budget-tracker';
import { redisService } from '../services/redis';
import { createIconGenerationProgressEvent } from '../types/events';
import type { DecodedIdToken } from 'firebase-admin/auth';

/**
 * Monthly AI budget limit in cents
 * This is the combined limit for all AI usage (text + image generation)
 */
const MONTHLY_AI_BUDGET_CENTS = 300; // $3.00 per user per month

interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
  startTime?: number;
}

const generationRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
generationRoutes.use('*', authMiddleware);

// ============================================================================
// BUDGET CHECK HELPER
// ============================================================================

/**
 * Check if user is within their monthly AI budget
 * Returns budget status and remaining cents
 */
async function checkBudget(
  userId: string,
  estimatedCostCents: number,
): Promise<{
  allowed: boolean;
  usedCents: number;
  remainingCents: number;
  message?: string;
}> {
  const aiUsageRepo = createAIUsageRepository();
  const budget = await aiUsageRepo.checkMonthlyBudget(
    userId,
    MONTHLY_AI_BUDGET_CENTS,
  );

  // Check if adding this cost would exceed budget
  if (budget.usedCents + estimatedCostCents > budget.limitCents) {
    return {
      allowed: false,
      usedCents: budget.usedCents,
      remainingCents: budget.remainingCents,
      message: `You've used all your AI credits.`,
    };
  }

  return {
    allowed: true,
    usedCents: budget.usedCents,
    remainingCents: budget.remainingCents,
  };
}

// ============================================================================
// AI QUOTA STATUS
// ============================================================================

/**
 * GET /api/generate/quota
 * Get current AI generation quota status as a percentage
 */
generationRoutes.get('/quota', async (c) => {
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

    const aiUsageRepo = createAIUsageRepository();
    const budget = await aiUsageRepo.checkMonthlyBudget(
      pgUser.id,
      MONTHLY_AI_BUDGET_CENTS,
    );

    const percentUsed = Math.ceil((budget.usedCents / budget.limitCents) * 100);

    return c.json({
      percentUsed,
      usedCents: budget.usedCents,
      limitCents: budget.limitCents,
      remainingCents: budget.remainingCents,
    });
  } catch (error) {
    console.error('[AI Quota] Error fetching quota:', error);
    return c.json({ error: 'Failed to fetch AI quota' }, 500);
  }
});

// ============================================================================
// THEME COLORS GENERATION
// ============================================================================

const GenerateColorsSchema = z.object({
  description: z
    .string()
    .min(10, 'Description must be at least 10 characters')
    .max(500),
  preset: z
    .enum([
      'modern',
      'classic',
      'playful',
      'professional',
      'minimal',
      'vibrant',
    ])
    .optional(),
});

// POST /api/generate/theme-colors - Generate theme colors using AI
generationRoutes.post(
  '/theme-colors',
  jsonValidator(GenerateColorsSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'generate.themeColors');

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating theme colors', {
        description: validated.description,
      });

      const timezone = c.req.header('X-Timezone');
      await ensurePostgresUser(user.uid, user.email, options, timezone);

      // TODO: Check if user is premium
      // For now, allow all users to generate (will be gated in frontend)

      const result = await generateThemeColors(
        validated.description,
        validated.preset,
      );

      if (!result.success) {
        logger.warn('Theme color generation failed', { error: result.error });
        return c.json({ error: result.error }, 400);
      }

      logger.info('Theme colors generated successfully');
      return c.json({ data: result.data });
    } catch (error) {
      logger.error('Theme color generation error', error);
      return c.json({ error: 'Failed to generate theme colors' }, 500);
    }
  },
);

// ============================================================================
// ICON GENERATION
// ============================================================================

const GenerateIconSchema = z.object({
  description: z
    .string()
    .min(3, 'Description must be at least 3 characters')
    .max(200),
  style: z.string().max(100).optional(),
  noPadding: z.boolean().optional(),
});

// Estimated cost for a single icon (Imagen Fast)
const ICON_COST_CENTS = 2;

// POST /api/generate/icon - Generate a single icon
generationRoutes.post('/icon', jsonValidator(GenerateIconSchema), async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'generate.icon');

  try {
    const validated = c.req.valid('json');
    logger.debug('Generating icon', { description: validated.description });

    const timezone = c.req.header('X-Timezone');
    const pgUser = await ensurePostgresUser(
      user.uid,
      user.email,
      options,
      timezone,
    );

    // Check monthly budget
    const budgetCheck = await checkBudget(pgUser.id, ICON_COST_CENTS);
    if (!budgetCheck.allowed) {
      return c.json(
        {
          error: budgetCheck.message,
          usedCents: budgetCheck.usedCents,
          remainingCents: budgetCheck.remainingCents,
        },
        429,
      );
    }

    const result = await generateSingleIcon(validated.description, {
      style: validated.style,
      noPadding: validated.noPadding,
    });

    // Log usage and broadcast SSE event (we still consumed the API call)
    if (result.model && result.responseTimeMs !== undefined) {
      const aiUsageRepo = createAIUsageRepository();
      await aiUsageRepo.recordImageUsageWithQuotaEvent(
        {
          userId: pgUser.id,
          endpoint: 'generate.icon',
          model: result.model,
          imageCount: result.imageCount || 0,
          costCents: result.costCents || 0,
          responseTimeMs: result.responseTimeMs,
          correlationId,
          error: result.error,
        },
        MONTHLY_AI_BUDGET_CENTS,
        user.uid,
      );
    }

    if (!result.success) {
      if (result.moderationRejection) {
        logger.warn('Icon moderation rejected', {
          description: validated.description,
        });
        return c.json(
          { error: 'Content policy violation', moderationRejection: true },
          400,
        );
      }
      logger.warn('Icon generation failed', { error: result.error });
      return c.json({ error: result.error }, 400);
    }

    logger.info('Icon generated successfully');
    return c.json({ svg: result.svg });
  } catch (error) {
    logger.error('Icon generation error', error);
    return c.json({ error: 'Failed to generate icon' }, 500);
  }
});

const GenerateIconBatchSchema = z.object({
  icons: z
    .array(
      z.object({
        key: z.string().min(1),
        description: z.string().min(3).max(200),
        style: z.string().max(100).optional(),
      }),
    )
    .min(1)
    .max(10), // Max 10 icons per batch
});

// POST /api/generate/icons - Generate multiple icons
generationRoutes.post(
  '/icons',
  jsonValidator(GenerateIconBatchSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'generate.icons');

    try {
      const validated = c.req.valid('json');
      const iconCount = validated.icons.length;
      logger.debug('Generating icon batch', { count: iconCount });

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Check monthly budget for all icons in batch
      const estimatedCost = iconCount * ICON_COST_CENTS;
      const budgetCheck = await checkBudget(pgUser.id, estimatedCost);
      if (!budgetCheck.allowed) {
        return c.json(
          {
            error: budgetCheck.message,
            usedCents: budgetCheck.usedCents,
            remainingCents: budgetCheck.remainingCents,
          },
          429,
        );
      }

      const results = await generateIconBatch(validated.icons);

      // Log usage for each generated icon (record individually, SSE event published once at end)
      const aiUsageRepo = createAIUsageRepository();
      let totalCost = 0;
      let totalImages = 0;
      const resultsArray = Array.from(results.entries());

      for (let i = 0; i < resultsArray.length; i++) {
        const [_key, result] = resultsArray[i];
        if (result.model && result.responseTimeMs !== undefined) {
          const isLast = i === resultsArray.length - 1;
          // Only publish SSE event on the last record
          if (isLast) {
            await aiUsageRepo.recordImageUsageWithQuotaEvent(
              {
                userId: pgUser.id,
                endpoint: 'generate.icons',
                model: result.model,
                imageCount: result.imageCount || 0,
                costCents: result.costCents || 0,
                responseTimeMs: result.responseTimeMs,
                correlationId,
                error: result.error,
              },
              MONTHLY_AI_BUDGET_CENTS,
              user.uid,
            );
          } else {
            await aiUsageRepo.recordImageUsage({
              userId: pgUser.id,
              endpoint: 'generate.icons',
              model: result.model,
              imageCount: result.imageCount || 0,
              costCents: result.costCents || 0,
              responseTimeMs: result.responseTimeMs,
              correlationId,
              error: result.error,
            });
          }
          totalCost += result.costCents || 0;
          totalImages += result.imageCount || 0;
        }
      }

      // Convert Map to object for JSON response
      const icons: Record<
        string,
        { success: boolean; svg?: string; error?: string }
      > = {};
      for (const [key, result] of results) {
        icons[key] = {
          success: result.success,
          svg: result.svg,
          error: result.error,
        };
      }

      logger.info('Icon batch generated', {
        count: iconCount,
        totalImages,
        totalCost,
      });
      return c.json({ icons });
    } catch (error) {
      logger.error('Icon batch generation error', error);
      return c.json({ error: 'Failed to generate icons' }, 500);
    }
  },
);

// GET /api/generate/icon/fallback - Get fallback icon
generationRoutes.get('/icon/fallback', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  return c.json({ svg: getFallbackIcon() });
});

// ============================================================================
// BACKGROUND GENERATION
// ============================================================================

const GenerateBackgroundSchema = z.object({
  description: z
    .string()
    .min(10, 'Description must be at least 10 characters')
    .max(500),
  variant: z.enum(['light', 'dark']),
  imageType: z.enum(['header', 'tab_bar']),
});

// Estimated cost for a background image (Imagen standard for better quality)
const BACKGROUND_COST_CENTS = 4;

// POST /api/generate/background - Generate a single background image
generationRoutes.post(
  '/background',
  jsonValidator(GenerateBackgroundSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'generate.background');

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating background', {
        description: validated.description,
        variant: validated.variant,
        imageType: validated.imageType,
      });

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Check monthly budget
      const budgetCheck = await checkBudget(pgUser.id, BACKGROUND_COST_CENTS);
      if (!budgetCheck.allowed) {
        return c.json(
          {
            error: budgetCheck.message,
            usedCents: budgetCheck.usedCents,
            remainingCents: budgetCheck.remainingCents,
          },
          429,
        );
      }

      const result = await generateBackgroundImage(
        validated.description,
        validated.variant,
        validated.imageType,
      );

      // Log usage and broadcast SSE event
      if (result.model && result.responseTimeMs !== undefined) {
        const aiUsageRepo = createAIUsageRepository();
        await aiUsageRepo.recordImageUsageWithQuotaEvent(
          {
            userId: pgUser.id,
            endpoint: 'generate.background',
            model: result.model,
            imageCount: result.imageCount || 0,
            costCents: result.costCents || 0,
            responseTimeMs: result.responseTimeMs,
            correlationId,
            error: result.error,
          },
          MONTHLY_AI_BUDGET_CENTS,
          user.uid,
        );
      }

      if (!result.success) {
        if (result.moderationRejection) {
          logger.warn('Background moderation rejected', {
            description: validated.description,
          });
          return c.json(
            { error: 'Content policy violation', moderationRejection: true },
            400,
          );
        }
        logger.warn('Background generation failed', { error: result.error });
        return c.json({ error: result.error }, 400);
      }

      logger.info('Background generated successfully');
      return c.json({ imageData: result.imageData });
    } catch (error) {
      logger.error('Background generation error', error);
      return c.json({ error: 'Failed to generate background' }, 500);
    }
  },
);

const GenerateAllBackgroundsSchema = z.object({
  description: z
    .string()
    .min(10, 'Description must be at least 10 characters')
    .max(500),
});

// POST /api/generate/backgrounds - Generate all 4 background variants
generationRoutes.post(
  '/backgrounds',
  jsonValidator(GenerateAllBackgroundsSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'generate.backgrounds');

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating all backgrounds', {
        description: validated.description,
      });

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Check monthly budget for all 4 backgrounds
      const estimatedCost = 4 * BACKGROUND_COST_CENTS;
      const budgetCheck = await checkBudget(pgUser.id, estimatedCost);
      if (!budgetCheck.allowed) {
        return c.json(
          {
            error: budgetCheck.message,
            usedCents: budgetCheck.usedCents,
            remainingCents: budgetCheck.remainingCents,
          },
          429,
        );
      }

      const results = await generateAllBackgrounds(validated.description);

      // Log usage for each generated background (SSE event published once at end)
      const aiUsageRepo = createAIUsageRepository();
      let totalCost = 0;
      let totalImages = 0;
      const resultsArray = Array.from(results.entries());

      for (let i = 0; i < resultsArray.length; i++) {
        const [key, result] = resultsArray[i];
        if (result.model && result.responseTimeMs !== undefined) {
          const isLast = i === resultsArray.length - 1;
          // Only publish SSE event on the last record
          if (isLast) {
            await aiUsageRepo.recordImageUsageWithQuotaEvent(
              {
                userId: pgUser.id,
                endpoint: 'generate.backgrounds',
                model: result.model,
                imageCount: result.imageCount || 0,
                costCents: result.costCents || 0,
                responseTimeMs: result.responseTimeMs,
                correlationId,
                error: result.error,
                metadata: { variant: key },
              },
              MONTHLY_AI_BUDGET_CENTS,
              user.uid,
            );
          } else {
            await aiUsageRepo.recordImageUsage({
              userId: pgUser.id,
              endpoint: 'generate.backgrounds',
              model: result.model,
              imageCount: result.imageCount || 0,
              costCents: result.costCents || 0,
              responseTimeMs: result.responseTimeMs,
              correlationId,
              error: result.error,
              metadata: { variant: key },
            });
          }
          totalCost += result.costCents || 0;
          totalImages += result.imageCount || 0;
        }
      }

      // Convert Map to object for JSON response
      const backgrounds: Record<
        string,
        { success: boolean; imageData?: string; error?: string }
      > = {};
      for (const [key, result] of results) {
        backgrounds[key] = {
          success: result.success,
          imageData: result.imageData,
          error: result.error,
        };
      }

      logger.info('All backgrounds generated', { totalImages, totalCost });
      return c.json({ backgrounds });
    } catch (error) {
      logger.error('Backgrounds generation error', error);
      return c.json({ error: 'Failed to generate backgrounds' }, 500);
    }
  },
);

// ============================================================================
// ICON SET ICON GENERATION (saves directly to icon set)
// ============================================================================

const GenerateIconSetIconSchema = z.object({
  iconSetId: z.string().uuid(),
  key: z.string().min(1).max(100),
  description: z.string().min(3).max(200),
  style: z.string().max(100).optional(),
  quality: z.enum(['fast', 'standard', 'high']).optional().default('standard'),
  noPadding: z.boolean().optional(),
});

// POST /api/generate/icon-set-icon - Generate and save icon to icon set
generationRoutes.post(
  '/icon-set-icon',
  jsonValidator(GenerateIconSetIconSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(correlationId, 'generate.iconSetIcon');

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating icon for set', {
        iconSetId: validated.iconSetId,
        key: validated.key,
      });

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Verify ownership of icon set
      const iconSetRepo = createIconSetRepository(options);
      const iconSet = await iconSetRepo.findByIdForUser(
        pgUser.id,
        validated.iconSetId,
      );
      if (!iconSet || iconSet.creatorId !== pgUser.id) {
        return c.json(
          { error: 'Icon set not found or not owned by user' },
          404,
        );
      }

      // Check monthly budget
      const budgetCheck = await checkBudget(pgUser.id, ICON_COST_CENTS);
      if (!budgetCheck.allowed) {
        return c.json(
          {
            error: budgetCheck.message,
            usedCents: budgetCheck.usedCents,
            remainingCents: budgetCheck.remainingCents,
          },
          429,
        );
      }

      // Get stroke width from icon set's line thickness setting
      const strokeWidth = LINE_THICKNESS_VALUES[iconSet.lineThk || 'thick'];

      // Progress callback publishes SSE events via Redis
      const onProgress = async (step: IconGenerationStep) => {
        const event = createIconGenerationProgressEvent(
          user.uid, // Firebase UID for routing
          validated.iconSetId,
          validated.key,
          step,
          correlationId,
        );
        await redisService.publish('data-changes', event);
      };

      // Generate the icon with progress events
      const result = await generateSingleIcon(validated.description, {
        style: validated.style,
        quality: validated.quality,
        noPadding: validated.noPadding,
        strokeWidth,
        onProgress,
      });

      // Log AI usage for billing
      const aiUsageRepo = createAIUsageRepository();

      // Log text moderation usage (Gemini tokens)
      if (result.textModerationUsage) {
        await aiUsageRepo.recordUsage({
          userId: pgUser.id,
          endpoint: 'generate.iconSetIcon.textModeration',
          model: result.textModerationUsage.model,
          usageType: 'text',
          promptTokens: result.textModerationUsage.promptTokens,
          completionTokens: result.textModerationUsage.completionTokens,
          totalTokens: result.textModerationUsage.totalTokens,
          responseTimeMs: result.textModerationUsage.responseTimeMs,
          promptCostCents: result.textModerationUsage.promptCostCents,
          completionCostCents: result.textModerationUsage.completionCostCents,
          totalCostCents: result.textModerationUsage.totalCostCents,
          correlationId,
          metadata: {
            iconSetId: validated.iconSetId,
            key: validated.key,
            type: 'text-moderation',
          },
        });
      }

      // Log image moderation usage (Vision SafeSearch)
      if (result.imageModerationUsage) {
        await aiUsageRepo.recordImageUsage({
          userId: pgUser.id,
          endpoint: 'generate.iconSetIcon.imageModeration',
          model: 'vision-safesearch',
          imageCount: result.imageModerationUsage.imageCount,
          costCents: result.imageModerationUsage.costCents,
          responseTimeMs: result.imageModerationUsage.responseTimeMs,
          correlationId,
          metadata: {
            iconSetId: validated.iconSetId,
            key: validated.key,
            type: 'image-moderation',
          },
        });
      }

      // Log image generation usage (Imagen) and broadcast SSE event
      if (result.model && result.responseTimeMs !== undefined) {
        await aiUsageRepo.recordImageUsageWithQuotaEvent(
          {
            userId: pgUser.id,
            endpoint: 'generate.iconSetIcon',
            model: result.model,
            imageCount: result.imageCount || 0,
            costCents: result.costCents || 0,
            responseTimeMs: result.responseTimeMs,
            correlationId,
            error: result.error,
            metadata: { iconSetId: validated.iconSetId, key: validated.key },
          },
          MONTHLY_AI_BUDGET_CENTS,
          user.uid,
        );
      }

      if (!result.success || !result.svg) {
        if (result.moderationRejection) {
          logger.warn('Icon moderation rejected', { reason: result.error });
          return c.json(
            {
              success: false,
              error: result.error || 'Content policy violation',
              failedStep: result.failedStep,
              moderationRejection: true,
              moderationDetails: result.moderationDetails,
            },
            400,
          );
        }
        return c.json(
          { success: false, error: result.error || 'Generation failed', failedStep: result.failedStep },
          400,
        );
      }

      // Skip database save for temporary preview icons (key starts with _)
      const isPreview = validated.key.startsWith('_');

      if (!isPreview) {
        // Save to icon set with all moderation data
        // nm/desc come from the moderated AI prompt (split back out for display)
        await iconSetRepo.upsertIcon(validated.iconSetId, {
          key: validated.key,
          nm: validated.key, // Use key as name for generation endpoint
          desc: validated.description,
          svg: result.svg,
          source: 'ai-generated',
          status: 'generated',
          textModeratedAt: result.textModeratedAt,
          moderatedAt: result.moderatedAt,
          moderatedAiPrompt: result.moderatedAiPrompt,
        });
        logger.info('Icon generated and saved to icon set', {
          moderatedAiPrompt: result.moderatedAiPrompt,
          textModeratedAt: result.textModeratedAt?.toISOString(),
          moderatedAt: result.moderatedAt?.toISOString(),
        });
      } else {
        logger.info('Icon generated for preview (not saved)');
      }

      logger.info('Returning icon generation response', {
        hasSvg: !!result.svg,
        hasPng: !!result.png,
        pngLength: result.png?.length,
      });

      return c.json({
        success: true,
        svg: result.svg,
        png: result.png,
        icon: {
          key: validated.key,
          svg: result.svg,
          source: 'ai-generated',
          status: 'generated',
        },
        // Include moderation data for saving later (preview icons with _temp key)
        moderation: {
          textModeratedAt: result.textModeratedAt?.toISOString(),
          moderatedAt: result.moderatedAt?.toISOString(),
          moderatedAiPrompt: result.moderatedAiPrompt,
        },
      });
    } catch (error) {
      logger.error('Icon set icon generation error', error);
      return c.json({ error: 'Failed to generate icon' }, 500);
    }
  },
);

// ============================================================================
// THEME BACKGROUND GENERATION (saves directly to theme)
// ============================================================================

const GenerateThemeBackgroundSchema = z.object({
  themeId: z.string().uuid(),
  description: z.string().min(10).max(500),
  variant: z.enum(['light', 'dark']),
  imageType: z.enum(['header', 'tab_bar']),
});

// POST /api/generate/theme-background - Generate and save background to theme
generationRoutes.post(
  '/theme-background',
  jsonValidator(GenerateThemeBackgroundSchema),
  async (c) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);
    const logger = TraceLogger.create(
      correlationId,
      'generate.themeBackground',
    );

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating background for theme', {
        themeId: validated.themeId,
        variant: validated.variant,
        imageType: validated.imageType,
      });

      const timezone = c.req.header('X-Timezone');
      const pgUser = await ensurePostgresUser(
        user.uid,
        user.email,
        options,
        timezone,
      );

      // Verify ownership of theme
      const themeRepo = createThemeRepository(options);
      const theme = await themeRepo.findByIdForUser(
        pgUser.id,
        validated.themeId,
      );
      if (!theme || theme.userId !== pgUser.id) {
        return c.json({ error: 'Theme not found or not owned by user' }, 404);
      }

      // Check monthly budget
      const budgetCheck = await checkBudget(pgUser.id, BACKGROUND_COST_CENTS);
      if (!budgetCheck.allowed) {
        return c.json(
          {
            error: budgetCheck.message,
            usedCents: budgetCheck.usedCents,
            remainingCents: budgetCheck.remainingCents,
          },
          429,
        );
      }

      // Generate the background
      const result = await generateBackgroundImage(
        validated.description,
        validated.variant,
        validated.imageType,
      );

      // Log usage and broadcast SSE event
      if (result.model && result.responseTimeMs !== undefined) {
        const aiUsageRepo = createAIUsageRepository();
        await aiUsageRepo.recordImageUsageWithQuotaEvent(
          {
            userId: pgUser.id,
            endpoint: 'generate.themeBackground',
            model: result.model,
            imageCount: result.imageCount || 0,
            costCents: result.costCents || 0,
            responseTimeMs: result.responseTimeMs,
            correlationId,
            error: result.error,
            metadata: {
              themeId: validated.themeId,
              variant: validated.variant,
              imageType: validated.imageType,
            },
          },
          MONTHLY_AI_BUDGET_CENTS,
          user.uid,
        );
      }

      if (!result.success || !result.imageData) {
        if (result.moderationRejection) {
          logger.warn('Background moderation rejected');
          return c.json(
            { error: 'Content policy violation', moderationRejection: true },
            400,
          );
        }
        return c.json({ error: result.error || 'Generation failed' }, 400);
      }

      // Save to theme
      await themeRepo.upsertBackground(
        validated.themeId,
        validated.imageType,
        validated.variant,
        {
          imageData: result.imageData,
          description: validated.description,
          isUploaded: false,
          status: 'generated',
        },
      );

      logger.info('Background generated and saved to theme');
      return c.json({
        success: true,
        imageData: result.imageData,
      });
    } catch (error) {
      logger.error('Theme background generation error', error);
      return c.json({ error: 'Failed to generate background' }, 500);
    }
  },
);

export default generationRoutes;
