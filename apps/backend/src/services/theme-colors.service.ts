/**
 * Theme Colors Generation Service
 *
 * Generates complete theme color palettes using AI.
 * Uses TrackedAIProvider for automatic usage tracking and limit enforcement.
 * Uses Gemini's structured output feature with JSON Schema for reliable responses.
 */

import { z } from 'zod';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { ThemeDataSchema, ThemeDataRawSchema, type ThemeData } from '@my-eb-app/shared/schemas/budget-tracker';
import { PromptGenerationService } from '@my-eb-app/shared';
import type { AIMessage } from '../lib/ai-providers';
import type { RepositoryOptions } from '../repositories/base.repository';

/**
 * Recursively removes null values from an object.
 * AI sometimes returns null for required fields which causes Zod validation to fail.
 */
function removeNullValues(obj: unknown): unknown {
  if (obj === null) {
    return undefined;
  }
  if (Array.isArray(obj)) {
    return obj.map(removeNullValues).filter((item) => item !== undefined);
  }
  if (typeof obj === 'object' && obj !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const cleaned = removeNullValues(value);
      if (cleaned !== undefined) {
        result[key] = cleaned;
      }
    }
    return result;
  }
  return obj;
}

/**
 * Normalizes a hex color string to valid #RRGGBB or #RRGGBBAA format.
 * Handles common AI generation issues:
 * - 3-digit hex (#RGB) -> expands to 6 digits
 * - 4-digit hex (#RGBA) -> expands to 8 digits
 * - Missing # prefix -> adds it
 * - Trailing characters (semicolons, etc.) -> removes them
 * Returns null if the value cannot be normalized to a valid hex color.
 */
function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;

  let hex = value.trim();

  // Add # if missing
  if (!hex.startsWith('#')) {
    hex = '#' + hex;
  }

  // Remove any trailing characters after valid hex (sometimes AI adds semicolons, etc.)
  const match = hex.match(/^#([0-9A-Fa-f]+)/);
  if (!match) return null;

  let digits = match[1];

  // Handle 3-digit hex (#RGB -> #RRGGBB)
  if (digits.length === 3) {
    digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2];
  }

  // Handle 4-digit hex (#RGBA -> #RRGGBBAA)
  if (digits.length === 4) {
    digits = digits[0] + digits[0] + digits[1] + digits[1] + digits[2] + digits[2] + digits[3] + digits[3];
  }

  // Must be 6 or 8 digits
  if (digits.length !== 6 && digits.length !== 8) return null;

  return '#' + digits.toUpperCase();
}

/**
 * Recursively normalizes hex color values in a theme object.
 * Applies normalizeHexColor to string values that look like colors.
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
      // Check if this is likely a color field
      const isColorField =
        typeof value === 'string' &&
        (value.includes('#') || /^[0-9A-Fa-f]{3,8}$/.test(value.trim()));

      if (isColorField) {
        const normalized = normalizeHexColor(value);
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
    const normalized = normalizeHexColor(obj);
    return normalized ?? obj;
  }

  return obj;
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
): Promise<ThemeColorsResult> {
  const prompt = PromptGenerationService.generateThemePrompt(description, preset);

  const messages: AIMessage[] = [
    {
      role: 'system',
      content: PromptGenerationService.getThemeGenerationSystemContext(),
    },
    { role: 'user', content: prompt },
  ];

  try {
    console.log(`[ThemeColors] Generating theme: "${description}" (preset: ${preset || 'none'})`);

    // Convert Zod schema to JSON Schema for structured outputs
    // Use ThemeDataRawSchema (simplified, no enums) to avoid Gemini's "too many states" error
    // The full ThemeDataSchema is used for validation after generation
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = z.toJSONSchema(ThemeDataRawSchema) as Record<string, unknown>;
      console.log('[ThemeColors] JSON Schema generated successfully');
    } catch (schemaError) {
      console.error('[ThemeColors] JSON Schema conversion failed:', schemaError);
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
    );

    console.log(`[ThemeColors] Response received - tokens: ${response.tokens.total}, model: ${response.model}`);

    // Check for empty response (typically indicates content was blocked by Gemini's safety filters)
    if (!response.content || response.content.trim().length === 0) {
      const errorMsg = 'Your theme description was flagged by our content filter. Please try a different description.';
      console.warn(`[ThemeColors] Empty response - likely safety filter block for: "${description}"`);
      await trackedAIProvider.updateUsageError(response.requestId, 'Content blocked by safety filter');
      return {
        success: false,
        error: errorMsg,
        moderationRejection: true,
        tokens: response.tokens,
        model: response.model,
      };
    }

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
          cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
        }
      }

      parsed = JSON.parse(cleanedContent);
    } catch {
      console.error('[ThemeColors] Failed to parse JSON:', response.content.substring(0, 500));
      await trackedAIProvider.updateUsageError(response.requestId, 'AI generated invalid JSON');
      return {
        success: false,
        error: 'AI generated invalid JSON',
        tokens: response.tokens,
        model: response.model,
      };
    }

    // Clean up null values - AI sometimes returns null for optional fields
    const cleaned = removeNullValues(parsed);

    // Normalize hex colors - AI sometimes returns invalid formats like #RRGGBBAA
    const normalized = normalizeThemeColors(cleaned);

    // Validate with Zod schema (should pass since we used structured output, but verify)
    const validated = ThemeDataSchema.safeParse(normalized);

    if (!validated.success) {
      // Log the problematic value for debugging
      const issue = validated.error.issues[0];
      if (issue?.path) {
        const path = issue.path.join('.');
        let problematicValue: unknown = normalized;
        for (const key of issue.path) {
          if (problematicValue && typeof problematicValue === 'object') {
            problematicValue = (problematicValue as Record<string, unknown>)[key as string];
          }
        }
        console.error(`[ThemeColors] Invalid value at ${path}:`, JSON.stringify(problematicValue));
      }
      const errorMsg = `AI generated invalid theme data: ${issue?.message || 'Schema validation failed'}`;
      console.error('[ThemeColors] Schema validation failed:', validated.error.issues);
      await trackedAIProvider.updateUsageError(response.requestId, errorMsg);
      return {
        success: false,
        error: errorMsg,
        tokens: response.tokens,
        model: response.model,
      };
    }

    console.log(`[ThemeColors] Successfully generated theme: "${description}"`);
    return {
      success: true,
      data: validated.data,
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
        error: 'Your theme description was flagged by our content filter. Please try a different description.',
        moderationRejection: true,
      };
    }

    return {
      success: false,
      error: errorMessage,
    };
  }
}
