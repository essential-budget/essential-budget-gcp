import { Hono } from 'hono';
import { z, ZodError } from 'zod';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { HTTPException } from 'hono/http-exception';
import { createCustomIconRepository, createUserRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { getCorrelationId } from '../middleware/correlationId';
import {
  CreateCustomIconSchema,
  UpdateCustomIconSchema,
  AIIconGenerateRequestSchema,
  AIIconGenerateResponseSchema,
  CUSTOM_ICON_LIMITS,
  generateIconKey,
} from '@my-eb-app/shared';
import type { AIMessage } from '../lib/ai-providers';

/**
 * Custom Icons Routes
 *
 * Provides CRUD operations for custom icons scoped to budgets,
 * and AI-powered icon generation using the integrated AI provider.
 */

const customIconsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
  };
}>();

// Apply auth middleware to all routes
customIconsApp.use('*', authMiddleware);

/**
 * Helper to check icon limits for a user
 */
async function checkIconLimit(
  pgUserId: string,
  options: ReturnType<typeof getRepositoryOptions>,
): Promise<{ allowed: boolean; current: number; limit: number; isPremium: boolean }> {
  const subscriptionService = createSubscriptionService(options);
  const subscription = await subscriptionService.getSubscriptionStatus(pgUserId);
  const isPremium = subscription.isPremium;
  const limit = isPremium ? CUSTOM_ICON_LIMITS.premium : CUSTOM_ICON_LIMITS.free;

  const customIconRepository = createCustomIconRepository(options);
  const current = await customIconRepository.countByUserId(pgUserId);

  return {
    allowed: current < limit,
    current,
    limit,
    isPremium,
  };
}

// GET /api/budgets/:budgetId/custom-icons - Get all custom icons for a budget
customIconsApp.get(
  '/budgets/:budgetId/custom-icons',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const options = getRepositoryOptions(c);

    try {
      const customIconRepository = createCustomIconRepository(options);
      const icons = await customIconRepository.findByBudgetId(budgetId);
      return c.json({ icons });
    } catch (error) {
      console.error('[Custom Icons] Error fetching icons:', error);
      return c.json({ error: 'Failed to fetch custom icons' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/custom-icons/:key - Get a specific custom icon by key
customIconsApp.get(
  '/budgets/:budgetId/custom-icons/:key',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const iconKey = c.req.param('key');
    const options = getRepositoryOptions(c);

    try {
      const customIconRepository = createCustomIconRepository(options);
      const icon = await customIconRepository.findByKey(budgetId, iconKey);

      if (!icon) {
        return c.json({ error: 'Custom icon not found' }, 404);
      }

      return c.json(icon);
    } catch (error) {
      console.error('[Custom Icons] Error fetching icon:', error);
      return c.json({ error: 'Failed to fetch custom icon' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/custom-icons - Create/upload a custom icon
customIconsApp.post(
  '/budgets/:budgetId/custom-icons',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    try {
      // Validate input
      const validated = CreateCustomIconSchema.parse(body);

      // Check icon limits
      const limitCheck = await checkIconLimit(pgUserId, options);
      if (!limitCheck.allowed) {
        return c.json(
          {
            error: 'Custom icon limit reached',
            current: limitCheck.current,
            limit: limitCheck.limit,
            isPremium: limitCheck.isPremium,
            message: limitCheck.isPremium
              ? `You have reached the maximum of ${limitCheck.limit} custom icons.`
              : `Free tier allows up to ${limitCheck.limit} custom icons. Upgrade to premium for up to ${CUSTOM_ICON_LIMITS.premium} icons.`,
          },
          403,
        );
      }

      const customIconRepository = createCustomIconRepository(options);

      // Generate unique key if not provided or if it already exists
      let iconKey = validated.key || generateIconKey(validated.nm);
      if (await customIconRepository.keyExists(budgetId, iconKey)) {
        iconKey = await customIconRepository.generateUniqueKey(
          budgetId,
          validated.nm,
        );
      }

      // Create the icon
      const icon = await customIconRepository.create(budgetId, {
        ...validated,
        key: iconKey,
      });

      console.log(
        `[Custom Icons] [${correlationId}] Created icon "${icon.nm}" (key: ${icon.key}) for budget ${budgetId}`,
      );

      return c.json(icon, 201);
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('[Custom Icons] Error creating icon:', error);
      return c.json({ error: 'Failed to create custom icon' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/custom-icons/:id - Update a custom icon
customIconsApp.put(
  '/budgets/:budgetId/custom-icons/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const iconId = c.req.param('id');
    const options = getRepositoryOptions(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    try {
      const validated = UpdateCustomIconSchema.parse(body);

      const customIconRepository = createCustomIconRepository(options);
      const icon = await customIconRepository.update(iconId, validated);

      if (!icon) {
        return c.json({ error: 'Custom icon not found' }, 404);
      }

      return c.json(icon);
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      console.error('[Custom Icons] Error updating icon:', error);
      return c.json({ error: 'Failed to update custom icon' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/custom-icons/:id - Delete a custom icon
customIconsApp.delete(
  '/budgets/:budgetId/custom-icons/:id',
  requireBudgetAccess('edit'),
  async (c) => {
    const iconId = c.req.param('id');
    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);

    try {
      const customIconRepository = createCustomIconRepository(options);
      const deleted = await customIconRepository.delete(iconId);

      if (!deleted) {
        return c.json({ error: 'Custom icon not found' }, 404);
      }

      console.log(
        `[Custom Icons] [${correlationId}] Deleted icon ${iconId}`,
      );

      return c.json({ success: true });
    } catch (error) {
      console.error('[Custom Icons] Error deleting icon:', error);
      return c.json({ error: 'Failed to delete custom icon' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/custom-icons/generate - Generate icon using AI
// This endpoint is rate-limited to 5 requests per minute via CloudArmor
customIconsApp.post(
  '/budgets/:budgetId/custom-icons/generate',
  requireBudgetAccess('edit'),
  async (c) => {
    // budgetId available via c.get('budgetId') if needed for logging
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const options = getRepositoryOptions(c);
    const correlationId = getCorrelationId(c);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    try {
      // Validate input
      const validated = AIIconGenerateRequestSchema.parse(body);

      // Check icon limits before generating
      const limitCheck = await checkIconLimit(pgUserId, options);
      if (!limitCheck.allowed) {
        return c.json(
          {
            error: 'Custom icon limit reached',
            current: limitCheck.current,
            limit: limitCheck.limit,
            isPremium: limitCheck.isPremium,
            message: limitCheck.isPremium
              ? `You have reached the maximum of ${limitCheck.limit} custom icons.`
              : `Free tier allows up to ${limitCheck.limit} custom icons. Upgrade to premium for up to ${CUSTOM_ICON_LIMITS.premium} icons.`,
          },
          403,
        );
      }

      // Get PostgreSQL user for AI tracking
      const userRepository = createUserRepository(options);
      const pgUser = await userRepository.findOrCreate(user.uid, user.email || '');

      console.log(
        `[AI Icon Generate] [${correlationId}] Request from user ${pgUser.id}: "${validated.description}"`,
      );

      // Build the AI prompt
      const systemPrompt = buildIconGenerationSystemPrompt(validated.style);
      const userPrompt = buildIconGenerationUserPrompt(
        validated.description,
        validated.conversationHistory,
        validated.iconCategories,
      );

      const messages: AIMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ];

      // Generate response schema for structured output
      const responseSchema = z.toJSONSchema(AIIconGenerateResponseSchema, {
        unrepresentable: 'any',
      }) as Record<string, unknown>;

      // Call AI provider with tracking
      const trackedAIProvider = createTrackedAIProvider(options);
      let aiResponse;
      let aiRequestId: string | undefined;

      try {
        aiResponse = await trackedAIProvider.getCompletion(
          pgUser.id,
          'icon-generate',
          messages,
          'low', // Icon generation is straightforward - Flash is sufficient
          undefined,
          correlationId,
          responseSchema,
        );
        aiRequestId = aiResponse.requestId;
      } catch (aiError) {
        console.error(
          `[AI Icon Generate] [${correlationId}] AI provider error:`,
          aiError,
        );

        if (aiError instanceof HTTPException) {
          throw aiError;
        }

        throw new HTTPException(503, {
          message: 'AI service temporarily unavailable. Please try again.',
        });
      }

      // Parse and validate AI response
      let parsedResponse;
      try {
        const cleanedContent = cleanAIResponse(aiResponse.content);
        parsedResponse = JSON.parse(cleanedContent);
      } catch (parseError) {
        console.error(
          `[AI Icon Generate] [${correlationId}] Failed to parse AI response:`,
          parseError,
        );

        if (aiRequestId) {
          await trackedAIProvider.updateUsageError(
            aiRequestId,
            'Failed to parse AI response as JSON',
          );
        }

        return c.json(
          {
            error: 'AI generated invalid response format',
            details: 'The AI response could not be parsed. Please try again.',
          },
          422,
        );
      }

      // Validate with Zod schema
      const validationResult =
        AIIconGenerateResponseSchema.safeParse(parsedResponse);
      if (!validationResult.success) {
        const errors = validationResult.error.issues.map(
          (issue) => `${issue.path.join('.')}: ${issue.message}`,
        );
        console.error(
          `[AI Icon Generate] [${correlationId}] Validation failed:`,
          errors,
        );

        if (aiRequestId) {
          await trackedAIProvider.updateUsageError(
            aiRequestId,
            `Validation failed: ${errors.join('; ')}`,
          );
        }

        return c.json(
          {
            error: 'AI generated invalid icon data',
            details: errors,
          },
          422,
        );
      }

      console.log(
        `[AI Icon Generate] [${correlationId}] Generated icon "${validationResult.data.suggestedName}"`,
      );

      // Return the generated icon data (not saved yet - user must confirm)
      return c.json({
        ...validationResult.data,
        tokens: aiResponse.tokens,
        model: aiResponse.model,
      });
    } catch (error) {
      if (error instanceof ZodError) {
        return c.json({ error: 'Invalid input', details: error.issues }, 400);
      }
      if (error instanceof HTTPException) {
        throw error;
      }
      console.error('[AI Icon Generate] Error:', error);
      return c.json({ error: 'Failed to generate icon' }, 500);
    }
  },
);

// GET /api/budgets/:budgetId/custom-icons-limit - Get user's custom icon limit info
customIconsApp.get(
  '/budgets/:budgetId/custom-icons-limit',
  requireBudgetAccess(),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const options = getRepositoryOptions(c);

    try {
      const limitInfo = await checkIconLimit(pgUserId, options);
      return c.json({
        current: limitInfo.current,
        limit: limitInfo.limit,
        remaining: limitInfo.limit - limitInfo.current,
        isPremium: limitInfo.isPremium,
      });
    } catch (error) {
      console.error('[Custom Icons] Error fetching limit:', error);
      return c.json({ error: 'Failed to fetch icon limit' }, 500);
    }
  },
);

/**
 * Build the system prompt for icon generation
 */
function buildIconGenerationSystemPrompt(
  style?: { color?: string; variant?: 'outline' | 'filled' | 'duotone' },
): string {
  const variant = style?.variant || 'outline';
  const colorHint = style?.color
    ? ` using ${style.color} as the primary color`
    : '';

  return `You are an expert SVG icon designer specializing in clean, minimalist icons for budget and finance applications.

DESIGN PRINCIPLES:
- Create simple, recognizable icons that work at small sizes (24x24 to 48x48 pixels)
- Use clean geometric shapes and consistent stroke widths
- Ensure the icon is visually balanced and centered
- Icons should be easily distinguishable even at small sizes
- Follow the ${variant} style (${
    variant === 'outline'
      ? 'stroked paths with no fill'
      : variant === 'filled'
        ? 'solid filled shapes'
        : 'two-tone with primary and accent colors'
  })${colorHint}

SVG REQUIREMENTS:
- ViewBox: Always use viewBox="0 0 24 24"
- Size: Do not include width/height attributes (will be set by CSS)
- Colors: Use "currentColor" for strokes/fills (allows CSS styling)
- Stroke width: Use stroke-width="1.5" or "2" for outline icons
- No external resources, fonts, or embedded images
- Keep SVG under 5KB for performance
- Use path elements when possible for simplicity

ICON CATEGORY SUGGESTION:
- If icon categories are provided, suggest the most appropriate one for grouping this icon
- Only suggest a category from the provided list
- The category should match where users would expect to find this icon

OUTPUT FORMAT:
Return a JSON object with:
- svg: The complete SVG element as a string
- suggestedName: A short, descriptive name (1-3 words)
- suggestedKey: A kebab-case key for identification
- explanation: Brief explanation of what the icon represents
- suggestedIconCategory: The category name where this icon should be grouped (from the provided list)

EXAMPLE OUTPUT:
{
  "svg": "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='10'/><path d='M12 6v6l4 2'/></svg>",
  "suggestedName": "Clock Timer",
  "suggestedKey": "clock-timer",
  "explanation": "A simple clock icon representing time or schedules",
  "suggestedIconCategory": "Finance"
}`;
}

/**
 * Build the user prompt for icon generation
 */
function buildIconGenerationUserPrompt(
  description: string,
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>,
  iconCategories?: string[],
): string {
  let prompt = '';

  // Include conversation history for refinement
  if (conversationHistory && conversationHistory.length > 0) {
    prompt += 'Previous conversation:\n';
    for (const msg of conversationHistory) {
      prompt += `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}\n`;
    }
    prompt += '\n';
  }

  prompt += `Please create an SVG icon based on this description:\n\n"${description}"`;

  // Include existing icon picker categories for AI to suggest appropriate grouping
  if (iconCategories && iconCategories.length > 0) {
    prompt += `\n\nAvailable icon categories for grouping: ${iconCategories.join(', ')}`;
    prompt += '\n\nPlease suggest which category this icon should be grouped under.';
  }

  return prompt;
}

/**
 * Clean AI response content (remove markdown code blocks if present)
 */
function cleanAIResponse(content: string): string {
  let cleaned = content.trim();

  // Remove markdown code blocks
  if (cleaned.startsWith('```')) {
    const endIndex = cleaned.lastIndexOf('```');
    if (endIndex > 3) {
      const startIndex = cleaned.indexOf('\n') + 1;
      cleaned = cleaned.substring(startIndex, endIndex).trim();
    } else {
      const startIndex = cleaned.indexOf('\n') + 1;
      cleaned = cleaned.substring(startIndex).trim();
    }
  }

  // Try to extract JSON if wrapped in other text
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    return jsonMatch[0];
  }

  return cleaned;
}

export default customIconsApp;
