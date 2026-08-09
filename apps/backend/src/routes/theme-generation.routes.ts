/**
 * Theme Generation Routes
 *
 * Premium endpoints for AI-powered theme and icon generation.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { jsonValidator } from '../utils/validation-helpers';
import { authMiddleware, requirePremium } from '../middleware/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
import { createIconSetRepository } from '../repositories';
import { createAIUsageRepository } from '../repositories/ai-usage.repository';
import { generateThemeColors } from '../services/theme-colors.service';
import {
  generateSingleIcon,
  generateIconBatch,
  getFallbackIcon,
  type IconGenerationStep,
} from '../services/icon-generation.service';
import {
  suggestIconMetadata,
  type IconMetadataSuggestion,
} from '../services/icon-metadata.service';
import { TraceLogger } from '../utils/logger';
import {
  LINE_THICKNESS_VALUES,
  CornerSmoothingSchema,
  DEFAULT_CORNER_SMOOTHING,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { redisService } from '../services/redis';
import { createIconGenerationProgressEvent } from '../types/events';
import { createCreditsService } from '../services/credits.service';
import { storeGeneratedIcon } from '../services/icon-generation-cache';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { aiCreditsFromCents } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';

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

  // Check if this cost fits in what is still spendable: monthly headroom
  // PLUS the purchased rollover balance (D8 draw order - remainingCents
  // already sums both).
  if (estimatedCostCents > budget.remainingCents) {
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
    const pgUser = await getAuthenticatedPgUser(c, options);

    const aiUsageRepo = createAIUsageRepository();
    // The menu AI meter reflects ALL metered AI spend, including receipt and
    // recipe scans, which draw the same unified dollar budget.
    const budget = await aiUsageRepo.checkMonthlyBudget(
      pgUser.id,
      MONTHLY_AI_BUDGET_CENTS,
    );

    const percentUsed = Math.ceil((budget.usedCents / budget.limitCents) * 100);

    // Cent fields are internal accounting; the credit fields are the
    // user-facing view of the same window (D7: 1 credit = 1 cent, meters
    // present credits only). usedCents is monthly-attributed spend; the
    // purchased fields carry the rollover pack balance for the combined
    // meter (D8).
    return c.json({
      percentUsed,
      usedCents: budget.usedCents,
      limitCents: budget.limitCents,
      remainingCents: budget.remainingCents,
      purchasedBalanceCents: budget.purchasedBalanceCents,
      purchasedDrawnWindowCents: budget.purchasedDrawnWindowCents,
      ...aiCreditsFromCents(budget.usedCents, budget.limitCents),
    });
  } catch (error) {
    console.error('[AI Quota] Error fetching quota:', error);
    return c.json({ error: 'Failed to fetch AI quota' }, 500);
  }
});

// ============================================================================
// THEME COLORS GENERATION
// ============================================================================

const GenerateColorsSchema = z
  .object({
    description: z.string().max(500).optional(),
    preset: z
      .enum([
        'americana',
        'candyPink',
        'christmas',
        'classic',
        'easter',
        'fuchsia',
        'halloween',
        'mechanic',
        'minimal',
        'modern',
        'neon',
        'newyears',
        'playful',
        'primary',
        'professional',
        'rustic',
        'thanksgiving',
        'tropical',
        'tuxedo',
        'vibrant',
      ])
      .optional(),
  })
  .refine((data) => data.description || data.preset, {
    message: 'Either description or preset is required',
  });

// POST /api/generate/theme-colors - Generate theme colors using AI.
// requirePremium (D-007 fix): AI Theme Generation is sold as a premium
// feature and the client's AIModeToggle gate was the only gate; the free
// Bring Your Own AI theme path never calls this route. Icon generation below
// stays auth-only because it is paid with purchased icon credits instead.
generationRoutes.post(
  '/theme-colors',
  requirePremium,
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

      const pgUser = await getAuthenticatedPgUser(c, options);

      // Generate theme colors using TrackedAIProvider (logs to ai_usage, enforces limits)
      const result = await generateThemeColors(
        pgUser.id,
        validated.description || '',
        validated.preset,
        options,
        correlationId,
        { firebaseUid: user.uid, limitCents: MONTHLY_AI_BUDGET_CENTS },
      );

      if (!result.success) {
        if (result.moderationRejection) {
          logger.warn('Theme color generation blocked by content filter', {
            description: validated.description,
          });
          return c.json(
            {
              error: result.error,
              moderationRejection: true,
              tokens: result.tokens,
              model: result.model,
            },
            400,
          );
        }

        logger.warn('Theme color generation failed', { error: result.error });
        return c.json(
          {
            error: result.error,
            tokens: result.tokens,
            model: result.model,
          },
          400,
        );
      }

      logger.info('Theme colors generated successfully', {
        tokens: result.tokens?.total,
        model: result.model,
      });
      return c.json({
        data: result.data,
        tokens: result.tokens,
        model: result.model,
      });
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

    const pgUser = await getAuthenticatedPgUser(c, options);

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

    // Log each image generation API call individually
    const aiUsageRepo = createAIUsageRepository();
    if (
      result.imageGenerationUsages &&
      result.imageGenerationUsages.length > 0
    ) {
      const usages = result.imageGenerationUsages;
      for (let i = 0; i < usages.length; i++) {
        const usage = usages[i];
        const isLastUsage = i === usages.length - 1;

        if (isLastUsage) {
          await aiUsageRepo.recordImageUsageWithQuotaEvent(
            {
              userId: pgUser.id,
              endpoint: 'generate.icon',
              model: usage.model,
              imageCount: usage.imageCount,
              costCents: usage.costCents,
              responseTimeMs: usage.responseTimeMs,
              correlationId,
              error: result.error,
            },
            MONTHLY_AI_BUDGET_CENTS,
            user.uid,
          );
        } else {
          await aiUsageRepo.recordImageUsage({
            userId: pgUser.id,
            endpoint: 'generate.icon',
            model: usage.model,
            imageCount: usage.imageCount,
            costCents: usage.costCents,
            responseTimeMs: usage.responseTimeMs,
            correlationId,
          });
        }
      }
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

      const pgUser = await getAuthenticatedPgUser(c, options);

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

      // Log each API call individually (SSE event published once at the very end)
      const aiUsageRepo = createAIUsageRepository();
      let totalCost = 0;
      let totalImages = 0;

      // Collect all individual usage records across all results
      const allImageGenerationUsages: Array<{
        model: string;
        imageCount: number;
        costCents: number;
        responseTimeMs: number;
        error?: string;
      }> = [];

      for (const [_key, result] of results) {
        if (result.imageGenerationUsages) {
          for (const usage of result.imageGenerationUsages) {
            allImageGenerationUsages.push({ ...usage, error: result.error });
            totalCost += usage.costCents;
            totalImages += usage.imageCount;
          }
        }
      }

      // Log each usage record, SSE event only on the last one
      for (let i = 0; i < allImageGenerationUsages.length; i++) {
        const usage = allImageGenerationUsages[i];
        const isLast = i === allImageGenerationUsages.length - 1;

        if (isLast) {
          await aiUsageRepo.recordImageUsageWithQuotaEvent(
            {
              userId: pgUser.id,
              endpoint: 'generate.icons',
              model: usage.model,
              imageCount: usage.imageCount,
              costCents: usage.costCents,
              responseTimeMs: usage.responseTimeMs,
              correlationId,
              error: usage.error,
            },
            MONTHLY_AI_BUDGET_CENTS,
            user.uid,
          );
        } else {
          await aiUsageRepo.recordImageUsage({
            userId: pgUser.id,
            endpoint: 'generate.icons',
            model: usage.model,
            imageCount: usage.imageCount,
            costCents: usage.costCents,
            responseTimeMs: usage.responseTimeMs,
            correlationId,
            error: usage.error,
          });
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
// ICON SET ICON GENERATION (saves directly to icon set)
// ============================================================================

const GenerateIconSetIconSchema = z.object({
  iconSetId: z.uuid(),
  key: z.string().min(1).max(100),
  description: z.string().min(3).max(200),
  style: z.string().max(100).optional(),
  quality: z.enum(['fast', 'standard', 'high']).optional().default('standard'),
  noPadding: z.boolean().optional(),
  cornerSmoothing: CornerSmoothingSchema.optional(),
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

    // Track credit consumption for potential refund in catch block
    let creditConsumed = false;
    let creditAmount = 1;
    let pgUserId: string | null = null;
    const creditsService = createCreditsService();

    try {
      const validated = c.req.valid('json');
      logger.debug('Generating icon for set', {
        iconSetId: validated.iconSetId,
        key: validated.key,
      });

      const pgUser = await getAuthenticatedPgUser(c, options);
      pgUserId = pgUser.id; // Track for potential refund in catch block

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

      // Check if icon set is published or revoked (can't generate icons for published/revoked sets)
      if (iconSet.pub || iconSet.revoked) {
        return c.json(
          {
            error: 'Icon set is published and cannot be modified',
            code: 'ICON_SET_PUBLISHED',
          },
          403,
        );
      }

      // Credit cost depends on quality level
      creditAmount =
        validated.quality === 'high'
          ? 3
          : validated.quality === 'standard'
            ? 2
            : 1;

      // Consume credits BEFORE generation (prevents gaming by closing browser)
      const consumeResult = await creditsService.consumeCredits({
        pgUserId: pgUser.id,
        firebaseUid: user.uid,
        userEmail: user.email || '',
        amount: creditAmount,
        reason: 'icon_generation',
        iconSetId: validated.iconSetId,
        iconKey: validated.key,
      });

      if (!consumeResult.success) {
        return c.json(
          {
            error: 'Insufficient credits',
            code: 'INSUFFICIENT_CREDITS',
            remaining: consumeResult.remaining,
          },
          402, // Payment Required
        );
      }

      // Track that we consumed a credit (for potential refund on technical failure)
      creditConsumed = true;

      // Get stroke width from icon set's line thickness setting
      const strokeWidth = LINE_THICKNESS_VALUES[iconSet.lineThk || 'thick'];

      // Get corner smoothing (use request override, then icon set default, then default constant)
      const cornerSmoothing =
        validated.cornerSmoothing ??
        iconSet.cornerSmoothing ??
        DEFAULT_CORNER_SMOOTHING;

      // Progress callback publishes SSE events via Redis
      const onProgress = async (
        step: IconGenerationStep,
        status: 'complete' | 'retry' = 'complete',
      ) => {
        const event = createIconGenerationProgressEvent(
          user.uid, // Firebase UID for routing
          validated.iconSetId,
          validated.key,
          step,
          correlationId,
          status,
        );
        await redisService.publish('data-changes', event);
      };

      // Generate the icon with progress events
      const result = await generateSingleIcon(validated.description, {
        style: validated.style,
        quality: validated.quality,
        lineThickness: iconSet.lineThk,
        noPadding: validated.noPadding,
        strokeWidth,
        cornerSmoothing,
        onProgress,
      });

      // Log AI usage for cost tracking (marked free since paid via icon credits, not monthly AI budget)
      const aiUsageRepo = createAIUsageRepository();

      // Log text moderation usage (Natural Language API - per-request billing)
      if (result.textModerationUsage) {
        await aiUsageRepo.recordUsage({
          userId: pgUser.id,
          endpoint: 'generate.iconSetIcon.textModeration',
          model: result.textModerationUsage.api,
          usageType: 'text',
          // Natural Language API uses per-request billing, not tokens
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          responseTimeMs: result.textModerationUsage.responseTimeMs,
          promptCostCents: 0,
          completionCostCents: 0,
          totalCostCents: result.textModerationUsage.costCents,
          correlationId,
          billingSource: 'credits',
          metadata: {
            iconSetId: validated.iconSetId,
            key: validated.key,
            type: 'text-moderation',
          },
        });
      }

      // Log each image moderation API call individually (Vision SafeSearch + Text Detection)
      // Marked free since icon generation is paid via icon credits, not monthly AI budget
      if (
        result.imageModerationUsages &&
        result.imageModerationUsages.length > 0
      ) {
        for (const usage of result.imageModerationUsages) {
          await aiUsageRepo.recordImageUsage({
            userId: pgUser.id,
            endpoint: 'generate.iconSetIcon.imageModeration',
            model: 'vision-safesearch-text-detection',
            imageCount: usage.imageCount,
            costCents: usage.costCents,
            responseTimeMs: usage.responseTimeMs,
            correlationId,
            billingSource: 'credits',
            metadata: {
              iconSetId: validated.iconSetId,
              key: validated.key,
              type: 'image-moderation',
            },
          });
        }
      }

      // Log each image generation API call individually (Imagen)
      // Marked free since icon generation is paid via icon credits, not monthly AI budget
      if (
        result.imageGenerationUsages &&
        result.imageGenerationUsages.length > 0
      ) {
        for (const usage of result.imageGenerationUsages) {
          await aiUsageRepo.recordImageUsage({
            userId: pgUser.id,
            endpoint: 'generate.iconSetIcon',
            model: usage.model,
            imageCount: usage.imageCount,
            costCents: usage.costCents,
            responseTimeMs: usage.responseTimeMs,
            correlationId,
            billingSource: 'credits',
            metadata: { iconSetId: validated.iconSetId, key: validated.key },
          });
        }
      }

      if (!result.success || !result.svg) {
        if (result.moderationRejection) {
          // Content filter failure = user's fault, DON'T refund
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

        // Technical failure = NOT user's fault, refund the credit
        if (creditConsumed) {
          try {
            await creditsService.refundCredits(
              pgUser.id,
              user.uid,
              creditAmount,
              `Technical failure: ${result.error || 'Generation failed'}`,
            );
            logger.info('Credit refunded due to technical failure', {
              error: result.error,
            });
          } catch (refundError) {
            // Log but don't fail the response - user already knows generation failed
            logger.error(
              'Failed to refund credit after technical failure',
              refundError,
            );
          }
        }

        return c.json(
          {
            success: false,
            error: result.error || 'Generation failed',
            failedStep: result.failedStep,
            creditRefunded: true, // Let frontend know credit was refunded
          },
          400,
        );
      }

      // Suggest category, tags, and expanded description based on icon name, description, and generated image
      // Use description as name hint when key is '_temp' (preview mode)
      // Pass the generated PNG so the AI can describe what it actually sees (vision)
      let suggestedMetadata: IconMetadataSuggestion | null = null;
      try {
        const nameForMetadata =
          validated.key === '_temp'
            ? validated.description.split(/[.,!?]/)[0].trim() // Use first sentence of description
            : validated.key;
        suggestedMetadata = await suggestIconMetadata(
          nameForMetadata,
          validated.description,
          result.png, // Pass the generated PNG for vision-based description
        );
        logger.debug('Icon metadata suggested', {
          category: suggestedMetadata.category,
          tagCount: suggestedMetadata.tags.length,
          hasExpandedDesc: !!suggestedMetadata.expandedDescription,
        });

        // Log AI usage for metadata suggestion (Gemini with optional vision)
        if (suggestedMetadata.usage) {
          const { calculateTokenCost } = await import(
            '../lib/config/ai-pricing.config'
          );
          const costs = calculateTokenCost(
            suggestedMetadata.usage.model,
            suggestedMetadata.usage.promptTokens,
            suggestedMetadata.usage.completionTokens,
          );
          await aiUsageRepo.recordUsage({
            userId: pgUser.id,
            endpoint: 'generate.iconSetIcon.metadata',
            model: suggestedMetadata.usage.model,
            usageType: suggestedMetadata.usage.usedVision ? 'vision' : 'text',
            promptTokens: suggestedMetadata.usage.promptTokens,
            completionTokens: suggestedMetadata.usage.completionTokens,
            totalTokens: suggestedMetadata.usage.totalTokens,
            responseTimeMs: suggestedMetadata.usage.responseTimeMs ?? 0,
            promptCostCents: costs.promptCostCents,
            completionCostCents: costs.completionCostCents,
            totalCostCents: costs.totalCostCents,
            correlationId,
            billingSource: 'credits',
            metadata: {
              iconSetId: validated.iconSetId,
              key: validated.key,
              type: 'metadata-suggestion',
              usedVision: suggestedMetadata.usage.usedVision,
            },
          });
        }

        // Send progress event for metadata suggestion completion
        await onProgress('metadata-suggestion');
      } catch (metadataError) {
        logger.warn('Failed to suggest icon metadata', {
          error: metadataError,
        });
        // Non-fatal - continue without metadata
      }

      // Skip database save for temporary preview icons (key starts with _).
      // Instead, cache the server-generated SVG + moderation under a token so
      // the client can save it later WITHOUT re-supplying the SVG.
      const isPreview = validated.key.startsWith('_');
      let generationId: string | undefined;

      if (!isPreview) {
        // Save to icon set with all moderation data and AI metadata
        await iconSetRepo.upsertIcon(validated.iconSetId, {
          key: validated.key,
          nm: validated.key, // Use key as name for generation endpoint
          desc: validated.description,
          svg: result.svg,
          status: 'generated',
          textModeratedAt: result.textModeratedAt,
          moderatedAt: result.moderatedAt,
          moderatedAiPrompt: result.moderatedAiPrompt,
          category: suggestedMetadata?.category,
          tags: suggestedMetadata?.tags,
          expandedDescription: suggestedMetadata?.expandedDescription,
        });
        logger.info('Icon generated and saved to icon set', {
          moderatedAiPrompt: result.moderatedAiPrompt,
          textModeratedAt: result.textModeratedAt?.toISOString(),
          moderatedAt: result.moderatedAt?.toISOString(),
        });
      } else {
        generationId = await storeGeneratedIcon(pgUser.id, {
          svg: result.svg,
          textModeratedAt: result.textModeratedAt?.toISOString(),
          moderatedAt: result.moderatedAt?.toISOString(),
          moderatedAiPrompt: result.moderatedAiPrompt,
          expandedDescription: suggestedMetadata?.expandedDescription,
        });
        logger.info('Icon generated for preview (cached for save)', {
          generationId,
        });
      }

      logger.info('Returning icon generation response', {
        hasSvg: !!result.svg,
        hasPng: !!result.png,
        pngLength: result.png?.length,
      });

      return c.json({
        success: true,
        // Token the client passes to the save endpoints; the server reads the
        // SVG + moderation it cached above. Present only for preview generations.
        generationId,
        svg: result.svg,
        png: result.png,
        icon: {
          key: validated.key,
          svg: result.svg,
          status: 'generated',
        },
        // AI-suggested category and tags (user-editable in the dialog)
        metadata: suggestedMetadata,
      });
    } catch (error) {
      logger.error('Icon set icon generation error', error);

      // Refund credit on unexpected errors (technical failures)
      if (creditConsumed && pgUserId) {
        try {
          await creditsService.refundCredits(
            pgUserId,
            user.uid,
            creditAmount,
            `Exception: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );
          logger.info('Credit refunded due to exception');
        } catch (refundError) {
          logger.error('Failed to refund credit after exception', refundError);
        }
      }

      return c.json(
        { error: 'Failed to generate icon', creditRefunded: creditConsumed },
        500,
      );
    }
  },
);

export default generationRoutes;
