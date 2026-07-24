/**
 * Theme Colors Generation Service
 *
 * Generates complete theme color palettes using AI.
 * Uses TrackedAIProvider for automatic usage tracking and limit enforcement.
 * Uses Gemini's structured output feature with JSON Schema for reliable responses.
 */

import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import type { RepositoryOptions } from '../repositories/base.repository';
import { createGoogleFontsRepository } from '../repositories/google-fonts.repository';
import {
  buildThemeColorsMessages,
  buildThemeColorsResponseSchema,
  parseThemeColorsResponse,
  THEME_COLORS_MAX_OUTPUT_TOKENS,
  THEME_COLORS_REASONING_LEVEL,
  THEME_COLORS_TEMPERATURE,
  THEME_COLORS_THINKING_BUDGET,
} from './theme-colors.core';

export const themeColorsDeps = {
  createTrackedAIProvider,
  createGoogleFontsRepository,
};

/** Default font to use when AI generates an invalid font name */
const DEFAULT_FONT = 'system-ui';

/**
 * Normalize font names in theme data.
 * - Fixes casing for valid fonts (case-insensitive match)
 * - Replaces completely invalid fonts with default
 *
 * @param themeData - The validated theme data
 * @param options - Repository options for database context
 * @returns Theme data with normalized font names
 */
async function normalizeThemeFonts(
  themeData: ThemeData,
  options?: RepositoryOptions,
): Promise<ThemeData> {
  const googleFontsRepo = themeColorsDeps.createGoogleFontsRepository(options);

  // Collect all unique font names from theme
  const fontNames = new Set<string>();
  fontNames.add(themeData.light.typography.heading);
  fontNames.add(themeData.light.typography.body);
  fontNames.add(themeData.dark.typography.heading);
  fontNames.add(themeData.dark.typography.body);

  // Normalize all fonts
  const normalizedFonts = await googleFontsRepo.normalizeFonts(
    Array.from(fontNames),
    DEFAULT_FONT,
  );

  // Log any font corrections
  for (const [original, normalized] of Object.entries(normalizedFonts)) {
    if (original !== normalized) {
      console.log(
        `[ThemeColors] Font normalized: "${original}" → "${normalized}"`,
      );
    }
  }

  // Apply normalized fonts to theme data
  return {
    ...themeData,
    light: {
      ...themeData.light,
      typography: {
        ...themeData.light.typography,
        heading: normalizedFonts[themeData.light.typography.heading],
        body: normalizedFonts[themeData.light.typography.body],
      },
    },
    dark: {
      ...themeData.dark,
      typography: {
        ...themeData.dark.typography,
        heading: normalizedFonts[themeData.dark.typography.heading],
        body: normalizedFonts[themeData.dark.typography.body],
      },
    },
  };
}

export interface ThemeColorsResult {
  success: boolean;
  data?: ThemeData;
  error?: string;
  /** True if error was due to content filter (not a system error) */
  moderationRejection?: boolean;
  tokens?: {
    prompt: number;
    completion: number;
    total: number;
  };
  model?: string;
}

/**
 * Generate theme colors using AI (Integrated AI - tracked for premium users)
 *
 * Uses Gemini's structured output feature with JSON Schema converted from Zod.
 * This guarantees valid JSON matching the schema (no parsing errors or invalid values).
 *
 * @param userId - PostgreSQL user ID for usage tracking
 * @param description - Description of the desired theme
 * @param preset - Optional style preset
 * @param options - Repository options for database context
 * @param correlationId - Optional correlation ID for request tracing
 */
export async function generateThemeColors(
  userId: string,
  description: string,
  preset?: string,
  options?: RepositoryOptions,
  correlationId?: string,
  quotaEvent?: { firebaseUid: string; limitCents: number },
): Promise<ThemeColorsResult> {
  const messages = buildThemeColorsMessages(description, preset);

  try {
    console.log(
      `[ThemeColors] Generating theme: "${description}" (preset: ${preset || 'none'})`,
    );

    // Convert Zod schema to JSON Schema for structured outputs
    // Use ThemeDataRawSchema (simplified, no enums) to avoid Gemini's "too many states" error
    // The full ThemeDataSchema is used for validation after generation
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = buildThemeColorsResponseSchema();
      console.log('[ThemeColors] JSON Schema generated successfully');
    } catch (schemaError) {
      console.error(
        '[ThemeColors] JSON Schema conversion failed:',
        schemaError,
      );
      return {
        success: false,
        error: 'Failed to prepare theme schema',
      };
    }

    // Use TrackedAIProvider for automatic usage tracking and limit enforcement
    const trackedAIProvider = themeColorsDeps.createTrackedAIProvider(options);
    const response = await trackedAIProvider.getCompletion(
      userId,
      'theme-colors',
      messages,
      THEME_COLORS_REASONING_LEVEL,
      THEME_COLORS_TEMPERATURE, // Slightly higher temperature for creative color choices
      correlationId,
      responseSchema, // Pass JSON Schema for structured output
      quotaEvent,
      THEME_COLORS_THINKING_BUDGET,
      { maxOutputTokens: THEME_COLORS_MAX_OUTPUT_TOKENS },
    );

    console.log(
      `[ThemeColors] Response received - tokens: ${response.tokens.total}, model: ${response.model}`,
    );

    // Check for empty response (typically indicates content was blocked by Gemini's safety filters)
    if (!response.content || response.content.trim().length === 0) {
      const errorMsg =
        'Your theme description was flagged by our content filter. Please try a different description.';
      console.warn(
        `[ThemeColors] Empty response - likely safety filter block for: "${description}"`,
      );
      await trackedAIProvider.updateUsageError(
        response.requestId,
        'Content blocked by safety filter',
      );
      return {
        success: false,
        error: errorMsg,
        moderationRejection: true,
        tokens: response.tokens,
        model: response.model,
      };
    }

    // Log raw AI response for debugging
    console.log('[ThemeColors] Raw AI response:', response.content);

    const parseResult = parseThemeColorsResponse(response.content);
    if (!parseResult.ok && parseResult.reason === 'invalid_json') {
      console.error(
        '[ThemeColors] Failed to parse JSON:',
        response.content.substring(0, 500),
      );
      await trackedAIProvider.updateUsageError(
        response.requestId,
        'AI generated invalid JSON',
      );
      return {
        success: false,
        error: 'AI generated invalid JSON',
        tokens: response.tokens,
        model: response.model,
      };
    }

    const parsedObj = parseResult.parsed as Record<string, unknown>;
    console.log(
      '[ThemeColors] Parsed light typography:',
      (parsedObj.light as Record<string, unknown>)?.typography,
    );
    console.log(
      '[ThemeColors] Parsed dark typography:',
      (parsedObj.dark as Record<string, unknown>)?.typography,
    );

    if (!parseResult.ok) {
      // Log full AI response and validation errors for debugging
      console.error('[ThemeColors] Schema validation failed');
      console.error('[ThemeColors] AI raw response:', response.content);
      console.error(
        '[ThemeColors] After cleanup/normalization:',
        JSON.stringify(parseResult.normalized, null, 2),
      );
      console.error(
        '[ThemeColors] Validation errors:',
        JSON.stringify(parseResult.validationError.issues, null, 2),
      );

      // Log each problematic value
      for (const issue of parseResult.validationError.issues) {
        if (issue?.path) {
          const path = issue.path.join('.');
          let problematicValue: unknown = parseResult.normalized;
          for (const key of issue.path) {
            if (problematicValue && typeof problematicValue === 'object') {
              problematicValue = (problematicValue as Record<string, unknown>)[
                key as string
              ];
            }
          }
          console.error(
            `[ThemeColors] Invalid value at ${path}:`,
            JSON.stringify(problematicValue),
          );
        }
      }

      await trackedAIProvider.updateUsageError(
        response.requestId,
        parseResult.error,
      );
      return {
        success: false,
        error: parseResult.error,
        tokens: response.tokens,
        model: response.model,
      };
    }

    // Log validated typography before normalization
    console.log(
      '[ThemeColors] Validated light typography:',
      parseResult.data.light.typography,
    );
    console.log(
      '[ThemeColors] Validated dark typography:',
      parseResult.data.dark.typography,
    );

    // Normalize font names - fix casing or replace invalid with default
    const normalizedTheme = await normalizeThemeFonts(
      parseResult.data,
      options,
    );

    // Log normalized typography
    console.log(
      '[ThemeColors] Normalized light typography:',
      normalizedTheme.light.typography,
    );
    console.log(
      '[ThemeColors] Normalized dark typography:',
      normalizedTheme.dark.typography,
    );

    console.log(`[ThemeColors] Successfully generated theme: "${description}"`);
    return {
      success: true,
      data: normalizedTheme,
      tokens: response.tokens,
      model: response.model,
    };
  } catch (error) {
    console.error('[ThemeColors] Error:', error);

    // Check if error is related to safety/content filtering
    const errorMessage = error instanceof Error ? error.message : String(error);
    const isSafetyBlock =
      errorMessage.includes('SAFETY') ||
      errorMessage.includes('blocked') ||
      errorMessage.includes('safety') ||
      errorMessage.includes('content policy') ||
      errorMessage.includes('harmful');

    if (isSafetyBlock) {
      console.warn(`[ThemeColors] Safety filter error for: "${description}"`);
      return {
        success: false,
        error:
          'Your theme description was flagged by our content filter. Please try a different description.',
        moderationRejection: true,
      };
    }

    return {
      success: false,
      error: errorMessage,
    };
  }
}
