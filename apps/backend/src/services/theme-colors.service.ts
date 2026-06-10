/**
 * Theme Colors Generation Service
 *
 * Generates complete theme color palettes using AI.
 * Uses TrackedAIProvider for automatic usage tracking and limit enforcement.
 * Uses Gemini's structured output feature with JSON Schema for reliable responses.
 */

import { z } from 'zod';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  ThemeDataSchema,
  ThemeDataRawSchema,
  type ThemeData,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  PromptGenerationService,
  CSS_NAMED_COLORS,
  isCssNamedColor,
  normalizeHexColor,
} from '@my-eb-app/shared';
import type { AIMessage } from '../lib/ai-providers';
import type { RepositoryOptions } from '../repositories/base.repository';
import { createGoogleFontsRepository } from '../repositories/google-fonts.repository';

/**
 * Recursively removes null and empty string values from an object.
 * AI sometimes returns null or "" for optional fields which causes Zod validation to fail.
 */
function removeNullAndEmptyValues(obj: unknown): unknown {
  if (obj === null) {
    return undefined;
  }
  // Empty strings should be treated as "no value" for optional color fields
  if (typeof obj === 'string' && obj.trim() === '') {
    return undefined;
  }
  if (Array.isArray(obj)) {
    return obj
      .map(removeNullAndEmptyValues)
      .filter((item) => item !== undefined);
  }
  if (typeof obj === 'object' && obj !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const cleaned = removeNullAndEmptyValues(value);
      if (cleaned !== undefined) {
        result[key] = cleaned;
      }
    }
    return result;
  }
  return obj;
}

/**
 * Normalizes a color value for storage.
 * - CSS named colors are kept as-is (they're valid)
 * - Hex colors are normalized (expanded, uppercased)
 * - Invalid colors return null
 */
function normalizeColorValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim().toLowerCase();

  // CSS named colors are valid - keep as-is (but lowercase for consistency)
  if (isCssNamedColor(trimmed)) {
    return trimmed;
  }

  // Try to normalize as hex color
  return normalizeHexColor(value);
}

/**
 * Checks if a string value might be a color (hex, CSS name, or looks like hex digits).
 */
function isLikelyColorValue(value: string): boolean {
  const trimmed = value.trim().toLowerCase();
  return (
    trimmed.includes('#') ||
    /^[0-9A-Fa-f]{3,8}$/.test(trimmed) ||
    CSS_NAMED_COLORS[trimmed] !== undefined
  );
}

/**
 * Recursively normalizes color values in a theme object.
 * Applies normalizeColorValue to string values that look like colors.
 */
function normalizeThemeColors(obj: unknown): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  // Handle arrays (like palette)
  if (Array.isArray(obj)) {
    return obj.map(normalizeThemeColors);
  }

  // Handle objects
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      // Check if this is likely a color field (hex, CSS name, or raw hex digits)
      const isColorField =
        typeof value === 'string' && isLikelyColorValue(value);

      if (isColorField) {
        const normalized = normalizeColorValue(value);
        result[key] = normalized ?? value; // Keep original if normalization fails
      } else if (typeof value === 'object') {
        result[key] = normalizeThemeColors(value);
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  // For strings in arrays (like palette items), try to normalize
  if (typeof obj === 'string') {
    const normalized = normalizeColorValue(obj);
    return normalized ?? obj;
  }

  return obj;
}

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
  const googleFontsRepo = createGoogleFontsRepository(options);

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
  const prompt = PromptGenerationService.generateThemePrompt(
    description,
    preset,
  );

  const messages: AIMessage[] = [
    {
      role: 'system',
      content: PromptGenerationService.getThemeGenerationSystemContext(),
    },
    { role: 'user', content: prompt },
  ];

  try {
    console.log(
      `[ThemeColors] Generating theme: "${description}" (preset: ${preset || 'none'})`,
    );

    // Convert Zod schema to JSON Schema for structured outputs
    // Use ThemeDataRawSchema (simplified, no enums) to avoid Gemini's "too many states" error
    // The full ThemeDataSchema is used for validation after generation
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = z.toJSONSchema(ThemeDataRawSchema) as Record<
        string,
        unknown
      >;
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
    const trackedAIProvider = createTrackedAIProvider(options);
    const response = await trackedAIProvider.getCompletion(
      userId,
      'theme-colors',
      messages,
      'medium',
      0.7, // Slightly higher temperature for creative color choices
      correlationId,
      responseSchema, // Pass JSON Schema for structured output
      quotaEvent,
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

    // Parse the JSON response (structured output should already be valid JSON)
    let parsed: unknown;
    try {
      // With structured output, response should be clean JSON
      let cleanedContent = response.content.trim();

      // Remove markdown code blocks if present (shouldn't happen with structured output, but just in case)
      if (cleanedContent.startsWith('```')) {
        const endIndex = cleanedContent.lastIndexOf('```');
        if (endIndex > 3) {
          const startIndex = cleanedContent.indexOf('\n') + 1;
          cleanedContent = cleanedContent
            .substring(startIndex, endIndex)
            .trim();
        }
      }

      parsed = JSON.parse(cleanedContent);

      // Log parsed typography for debugging
      const parsedObj = parsed as Record<string, unknown>;
      console.log(
        '[ThemeColors] Parsed light typography:',
        (parsedObj.light as Record<string, unknown>)?.typography,
      );
      console.log(
        '[ThemeColors] Parsed dark typography:',
        (parsedObj.dark as Record<string, unknown>)?.typography,
      );
    } catch {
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

    // Clean up null and empty string values - AI sometimes returns null or "" for optional fields
    const cleaned = removeNullAndEmptyValues(parsed);

    // Normalize hex colors - AI sometimes returns invalid formats like #RRGGBBAA
    const normalized = normalizeThemeColors(cleaned);

    // Validate with Zod schema (should pass since we used structured output, but verify)
    const validated = ThemeDataSchema.safeParse(normalized);

    if (!validated.success) {
      // Log full AI response and validation errors for debugging
      console.error('[ThemeColors] Schema validation failed');
      console.error('[ThemeColors] AI raw response:', response.content);
      console.error(
        '[ThemeColors] After cleanup/normalization:',
        JSON.stringify(normalized, null, 2),
      );
      console.error(
        '[ThemeColors] Validation errors:',
        JSON.stringify(validated.error.issues, null, 2),
      );

      // Log each problematic value
      for (const issue of validated.error.issues) {
        if (issue?.path) {
          const path = issue.path.join('.');
          let problematicValue: unknown = normalized;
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

      const firstIssue = validated.error.issues[0];
      const errorMsg = `AI generated invalid theme data: ${firstIssue?.message || 'Schema validation failed'}`;
      await trackedAIProvider.updateUsageError(response.requestId, errorMsg);
      return {
        success: false,
        error: errorMsg,
        tokens: response.tokens,
        model: response.model,
      };
    }

    // Log validated typography before normalization
    console.log(
      '[ThemeColors] Validated light typography:',
      validated.data.light.typography,
    );
    console.log(
      '[ThemeColors] Validated dark typography:',
      validated.data.dark.typography,
    );

    // Normalize font names - fix casing or replace invalid with default
    const normalizedTheme = await normalizeThemeFonts(validated.data, options);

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
