/**
 * Icon Generation Service
 *
 * Generates icons using AI (Imagen) and converts to SVG using potrace.
 * Includes content moderation via Google Vision AI SafeSearch before potrace.
 */

import {
  getImageGenerationProvider,
  getContentModerationProvider,
  type ImagenQuality,
} from '../lib/ai-providers';
import {
  pngToOptimizedSvg,
  validateSvg,
  generateFallbackIcon,
  normalizeIconSvg,
} from './potrace.service';
import type { LineThickness } from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Maximum number of retries when text is detected in generated images.
 * Each retry generates a new image, which costs money, so we limit this.
 */
const MAX_TEXT_DETECTION_RETRIES = 2;

/** Text moderation usage info (Natural Language API) */
export interface TextModerationUsage {
  /** API used for moderation (e.g., 'natural-language-moderate-text') */
  api: string;
  /** Cost in cents (~$1.50 per 1000 requests = 0.15 cents per request) */
  costCents: number;
  /** Response time in milliseconds */
  responseTimeMs: number;
}

/** Single image moderation API call usage */
export interface ImageModerationUsage {
  imageCount: number;
  costCents: number;
  responseTimeMs: number;
}

/** Single image generation API call usage */
export interface ImageGenerationUsage {
  model: string;
  imageCount: number;
  costCents: number;
  responseTimeMs: number;
}

/** Which step in the generation pipeline failed */
export type IconGenerationStep =
  | 'text-moderation'
  | 'image-generation'
  | 'image-moderation'
  | 'svg-conversion'
  | 'metadata-suggestion';

export interface IconGenerationResult {
  success: boolean;
  svg?: string;
  png?: string; // Base64 PNG from AI generation (for preview)
  error?: string;
  /** Which step failed (only set on failure) */
  failedStep?: IconGenerationStep;
  moderationRejection?: boolean;
  /** Detailed user-facing explanation for moderation rejection */
  moderationDetails?: string;
  /** Timestamp when the text prompt passed content moderation */
  textModeratedAt?: Date;
  /** Timestamp when the image passed content moderation */
  moderatedAt?: Date;
  /** The moderated AI prompt (frozen at moderation time for safe publishing) */
  moderatedAiPrompt?: string;
  // Usage tracking for ai_usage logging (individual API calls)
  textModerationUsage?: TextModerationUsage;
  /** Individual image generation API calls (one per attempt) */
  imageGenerationUsages?: ImageGenerationUsage[];
  /** Individual image moderation API calls (one per attempt) */
  imageModerationUsages?: ImageModerationUsage[];
  /** Number of retries due to text detected in generated images */
  textDetectionRetries?: number;
}

/**
 * Map line thickness setting to prompt descriptor
 */
const LINE_THICKNESS_PROMPT: Record<LineThickness, string> = {
  thin: 'thin',
  medium: 'medium-weight',
  thick: 'bold',
};

/**
 * Build icon prompt - keep it visual and explicit about constraints
 *
 * Note: Imagen does NOT support system prompts, so all instructions must be in the main prompt.
 * We request black lines on white background because potrace needs high contrast.
 * The final SVG will use currentColor for theming.
 *
 * @param description - What the icon should depict
 * @param style - Optional style theme for the icon set
 * @param lineThickness - Line weight for the icon (thin/medium/thick)
 */
function buildIconPrompt(
  description: string,
  style?: string,
  lineThickness?: LineThickness,
): string {
  // Line weight descriptor (default to medium if not specified)
  const lineWeight = LINE_THICKNESS_PROMPT[lineThickness ?? 'medium'];

  // User's description FIRST with "outlined icon" for non-filled output
  // Research: "outlined icon" + "transparent interior" produces line art, not solid fills
  // "simple" and "minimal details" to reduce complexity
  let prompt = `Simple outlined icon of ${description}, ${lineWeight} black lines, transparent interior, minimal details.`;

  // Style modifier if provided
  if (style) {
    prompt += ` ${style} style.`;
  }

  // Technical requirements for potrace processing
  prompt += ` Clean outline strokes on plain white background.`;

  // Explicit constraints to prevent common AI issues
  // NOTE: negativePrompt is NOT supported by Imagen 4.0, so constraints must be in the prompt
  prompt += ` CRITICAL: This is a text-free icon - absolutely no letters, numbers, words, labels, or writing of any kind.`;
  prompt += ` No frame, box, or border around the icon.`;
  prompt += ` Just the icon itself, clean minimal line art style like Lucide icons.`;

  return prompt;
}

/**
 * Map API errors to user-friendly messages
 */
function mapApiErrorToUserMessage(error: string): string {
  // Google API rate limiting / capacity issues
  if (
    error.includes('RESOURCE_EXHAUSTED') ||
    error.includes('out of capacity')
  ) {
    return 'The AI image service is temporarily busy. Please try again in a few moments.';
  }

  // Quota exceeded
  if (error.includes('QUOTA_EXCEEDED') || error.includes('quota')) {
    return 'Service quota exceeded. Please try again later.';
  }

  // Invalid API key or auth issues
  if (
    error.includes('PERMISSION_DENIED') ||
    error.includes('API_KEY_INVALID')
  ) {
    return 'Service configuration error. Please contact support.';
  }

  // Network/timeout errors
  if (error.includes('DEADLINE_EXCEEDED') || error.includes('timeout')) {
    return 'The request timed out. Please try again.';
  }

  // Generic server errors
  if (error.includes('INTERNAL') || error.includes('500')) {
    return 'The AI service encountered an error. Please try again.';
  }

  // Return original if no mapping found (shouldn't show raw JSON though)
  // Try to extract a readable message from JSON error format
  try {
    const parsed = JSON.parse(error);
    if (parsed.error?.message) {
      // If it's still a technical message, provide a generic one
      if (parsed.error.message.includes('RESOURCE_EXHAUSTED')) {
        return 'The AI image service is temporarily busy. Please try again in a few moments.';
      }
      return parsed.error.message;
    }
  } catch {
    // Not JSON, return as-is if it's readable
  }

  // Fallback for unrecognized errors
  return 'Image generation failed. Please try again.';
}

/** Progress callback for streaming step completion (can be async) */
export type IconGenerationProgressCallback = (
  step: IconGenerationStep,
  status?: 'complete' | 'retry',
) => void | Promise<void>;

export interface IconGenerationOptions {
  style?: string;
  quality?: ImagenQuality;
  /** Line thickness for the AI prompt (thin/medium/thick) */
  lineThickness?: LineThickness;
  /** Skip the 10% Lucide-style padding around the icon */
  noPadding?: boolean;
  /** SVG stroke width to add for thicker lines (in viewBox units). Default: 8 */
  strokeWidth?: number;
  /**
   * Corner smoothing percentage (0-100) for potrace conversion
   * 0% = sharp corners, 77% = balanced (default), 100% = smooth curves
   */
  cornerSmoothing?: number;
  /** Callback fired when each step completes successfully */
  onProgress?: IconGenerationProgressCallback;
}

/**
 * Generate a single icon using AI + potrace
 *
 * @param description - What the icon should represent (e.g., "grocery shopping cart")
 * @param options - Generation options (style, quality, noPadding)
 * @returns SVG content or error
 */
export async function generateSingleIcon(
  description: string,
  options: IconGenerationOptions = {},
): Promise<IconGenerationResult> {
  const {
    style,
    quality = 'standard',
    lineThickness,
    noPadding = false,
    strokeWidth,
    cornerSmoothing,
    onProgress,
  } = options;
  const moderationProvider = getContentModerationProvider();

  try {
    console.log(
      `[IconGeneration] Generating icon: "${description}" with quality: ${quality}`,
    );

    // =========================================================================
    // TEXT MODERATION - Must pass before generating the image
    // Uses Gemini AI to check if the prompt is appropriate
    // =========================================================================
    console.log(
      `[IconGeneration] Running text moderation for: "${description}"`,
    );
    const textModerationResult = await moderationProvider.moderateText(
      description,
    );

    // Extract text moderation usage for billing
    const textModerationUsage = textModerationResult.usage;

    if (!textModerationResult.approved) {
      console.warn(
        `[IconGeneration] Text moderation rejected: "${description}"`,
        {
          reason: textModerationResult.rejectionReason,
          flaggedCategories: textModerationResult.flaggedCategories,
        },
      );
      return {
        success: false,
        error: textModerationResult.rejectionReason || 'Text moderation failed',
        failedStep: 'text-moderation',
        moderationRejection: true,
        moderationDetails: textModerationResult.rejectionDetails,
        textModerationUsage,
      };
    }

    // Record text moderation success timestamp
    const textModeratedAt = new Date();
    console.log(
      `[IconGeneration] Text moderation passed at ${textModeratedAt.toISOString()}`,
    );
    await onProgress?.('text-moderation');

    // =========================================================================
    // IMAGE GENERATION + MODERATION - Combined with text detection retry
    // Uses a single Vision API call for both SafeSearch and text detection
    // =========================================================================
    const provider = getImageGenerationProvider();
    const prompt = buildIconPrompt(description, style, lineThickness);
    console.log(`[IconGeneration] Full prompt: "${prompt}"`);

    // Track individual API call usage records (for logging)
    const imageGenerationUsages: ImageGenerationUsage[] = [];
    const imageModerationUsages: ImageModerationUsage[] = [];
    let textDetectionRetries = 0;
    let pngBase64: string | undefined;
    let imageModerationResult:
      | Awaited<
          ReturnType<typeof moderationProvider.moderateImageWithTextDetection>
        >['moderation']
      | undefined;

    // Retry loop: generate image, run combined moderation, retry if text detected
    for (let attempt = 0; attempt <= MAX_TEXT_DETECTION_RETRIES; attempt++) {
      if (attempt > 0) {
        console.log(
          `[IconGeneration] Retry ${attempt}/${MAX_TEXT_DETECTION_RETRIES} due to text detected in image`,
        );
        textDetectionRetries = attempt;
      }

      const imageResult = await provider.generateIcon(prompt, quality);
      console.log(
        `[IconGeneration] Imagen result (attempt ${attempt + 1}): success=${
          imageResult.success
        }, imageCount=${imageResult.images.length}, error=${
          imageResult.error || 'none'
        }`,
      );

      // Record individual image generation API call
      if (imageResult.model) {
        imageGenerationUsages.push({
          model: imageResult.model,
          imageCount: imageResult.imageCount || 1,
          costCents: imageResult.costCents || 0,
          responseTimeMs: imageResult.responseTimeMs || 0,
        });
      }

      // Check for moderation rejection from Imagen's built-in filter
      const isContentFiltered =
        imageResult.error &&
        (imageResult.error.includes('MODERATION_REJECTED') ||
          imageResult.error.includes('Content filtered') ||
          imageResult.error.includes('content may have been filtered') ||
          imageResult.error.includes('blocked for safety'));

      if (isContentFiltered) {
        console.warn(
          `[IconGeneration] Imagen content filter triggered: "${description}"`,
          { error: imageResult.error },
        );

        let userMessage = 'The image generator flagged this description.';
        const reasonMatch = imageResult.error?.match(
          /Content filtered:\s*(.+?)(?:\.|$)/i,
        );
        if (reasonMatch?.[1]) {
          userMessage += ` Reason: "${reasonMatch[1].trim()}"`;
        }
        userMessage +=
          '\n\nTry:\n• Rephrasing with different words\n• Being more specific about what you want\n• Using simpler, more literal terms';

        return {
          success: false,
          error: userMessage,
          failedStep: 'image-generation',
          moderationRejection: true,
          moderationDetails: imageResult.error,
          textModeratedAt,
          textModerationUsage,
          imageGenerationUsages,
          imageModerationUsages,
          textDetectionRetries:
            textDetectionRetries > 0 ? textDetectionRetries : undefined,
        };
      }

      if (!imageResult.success || imageResult.images.length === 0) {
        return {
          success: false,
          error: mapApiErrorToUserMessage(
            imageResult.error || 'Image generation failed',
          ),
          failedStep: 'image-generation',
          textModeratedAt,
          textModerationUsage,
          imageGenerationUsages,
          imageModerationUsages,
          textDetectionRetries:
            textDetectionRetries > 0 ? textDetectionRetries : undefined,
        };
      }

      pngBase64 = imageResult.images[0];

      // Combined SafeSearch + text detection in a single API call
      console.log(
        `[IconGeneration] Running combined moderation (SafeSearch + text detection)...`,
      );
      const combinedResult =
        await moderationProvider.moderateImageWithTextDetection(pngBase64);
      imageModerationResult = combinedResult.moderation;

      // Record individual moderation API call (includes both SafeSearch and text detection)
      if (combinedResult.moderation.usage) {
        imageModerationUsages.push({
          imageCount: combinedResult.moderation.usage.imageCount,
          costCents: combinedResult.moderation.usage.costCents,
          responseTimeMs: combinedResult.moderation.usage.responseTimeMs,
        });
      }

      // If SafeSearch fails, fail immediately (no retry - content issue won't change)
      if (!combinedResult.moderation.approved) {
        console.warn(
          `[IconGeneration] Image moderation rejected: "${description}"`,
          {
            reason: combinedResult.moderation.rejectionReason,
            categories: combinedResult.moderation.categories,
          },
        );
        return {
          success: false,
          png: pngBase64,
          error:
            combinedResult.moderation.rejectionReason ||
            'Image moderation failed',
          failedStep: 'image-moderation',
          moderationRejection: true,
          moderationDetails: combinedResult.moderation.rejectionDetails,
          textModeratedAt,
          textModerationUsage,
          imageGenerationUsages,
          imageModerationUsages,
          textDetectionRetries:
            textDetectionRetries > 0 ? textDetectionRetries : undefined,
        };
      }

      // SafeSearch passed - check for text
      if (!combinedResult.textDetection.hasText) {
        console.log(`[IconGeneration] No text detected, moderation passed`);
        break;
      }

      // Text was detected - retry if we haven't hit the limit
      console.warn(
        `[IconGeneration] Text detected in generated image: ${combinedResult.textDetection.detectedTexts.join(
          ', ',
        )}`,
      );

      // Notify frontend that we're retrying (so progress UI resets to image-generation step)
      if (attempt < MAX_TEXT_DETECTION_RETRIES) {
        await onProgress?.('image-generation', 'retry');
      }

      if (attempt === MAX_TEXT_DETECTION_RETRIES) {
        // Max retries reached - fail with friendly error
        console.error(
          `[IconGeneration] Max retries (${MAX_TEXT_DETECTION_RETRIES}) reached, text still present in image`,
        );
        return {
          success: false,
          png: pngBase64,
          error:
            'The AI kept generating text in the icon. Please try again or use a different description.',
          failedStep: 'image-generation',
          textModeratedAt,
          textModerationUsage,
          imageGenerationUsages,
          imageModerationUsages,
          textDetectionRetries,
        };
      }
      // Otherwise, loop continues to retry image generation
    }

    // TypeScript guard - these will always be set by the loop above
    if (!pngBase64 || !imageModerationResult) {
      return {
        success: false,
        error: 'Image generation failed unexpectedly',
        failedStep: 'image-generation',
        textModeratedAt,
        textModerationUsage,
        imageGenerationUsages,
        imageModerationUsages,
      };
    }

    await onProgress?.('image-generation');

    // Record moderation success timestamp
    const moderatedAt = new Date();
    console.log(
      `[IconGeneration] Content moderation passed at ${moderatedAt.toISOString()}`,
    );
    await onProgress?.('image-moderation');

    // =========================================================================
    // Convert PNG to SVG using potrace (only if moderation passed)
    // =========================================================================
    const svgResult = await pngToOptimizedSvg(pngBase64, {
      noPadding,
      strokeWidth,
      cornerSmoothing,
    });

    if (!svgResult.success || !svgResult.svg) {
      console.error(`[IconGeneration] Potrace failed for: "${description}"`);
      return {
        success: false,
        png: pngBase64, // Still return PNG even if SVG conversion failed
        error: svgResult.error || 'SVG conversion failed',
        failedStep: 'svg-conversion',
        textModeratedAt,
        moderatedAt,
        textModerationUsage,
        imageGenerationUsages,
        imageModerationUsages,
        textDetectionRetries:
          textDetectionRetries > 0 ? textDetectionRetries : undefined,
      };
    }

    // Validate SVG output
    const validation = validateSvg(svgResult.svg);
    if (!validation.valid) {
      console.error(
        `[IconGeneration] Invalid SVG for: "${description}" - ${validation.error}`,
      );
      return {
        success: false,
        png: pngBase64, // Still return PNG even if SVG validation failed
        error: validation.error,
        failedStep: 'svg-conversion',
        textModeratedAt,
        moderatedAt,
        textModerationUsage,
        imageGenerationUsages,
        imageModerationUsages,
        textDetectionRetries:
          textDetectionRetries > 0 ? textDetectionRetries : undefined,
      };
    }

    // Normalize for theming (use currentColor)
    const normalizedSvg = normalizeIconSvg(svgResult.svg);
    await onProgress?.('svg-conversion');

    console.log(
      `[IconGeneration] Successfully generated icon: "${description}", pngLength=${
        pngBase64?.length
      }${textDetectionRetries > 0 ? `, retries=${textDetectionRetries}` : ''}`,
    );
    return {
      success: true,
      svg: normalizedSvg,
      png: pngBase64, // Include PNG for preview
      textModeratedAt,
      moderatedAt,
      moderatedAiPrompt: description, // Freeze prompt at moderation time for safe publishing
      textModerationUsage,
      imageGenerationUsages,
      imageModerationUsages,
      textDetectionRetries:
        textDetectionRetries > 0 ? textDetectionRetries : undefined,
    };
  } catch (error) {
    console.error(
      `[IconGeneration] Error generating icon: "${description}"`,
      error,
    );
    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';
    return {
      success: false,
      error: mapApiErrorToUserMessage(errorMessage),
    };
  }
}

/**
 * Generate multiple icons in batch
 *
 * @param iconDescriptions - Array of {key, description, style?, noPadding?} objects
 * @param defaultOptions - Default options applied to all icons
 * @returns Map of key -> SVG or fallback
 */
export async function generateIconBatch(
  iconDescriptions: Array<{
    key: string;
    description: string;
    style?: string;
    noPadding?: boolean;
  }>,
  defaultOptions?: Omit<IconGenerationOptions, 'style'>,
): Promise<Map<string, IconGenerationResult>> {
  const results = new Map<string, IconGenerationResult>();

  // Process sequentially to avoid rate limits
  for (const { key, description, style, noPadding } of iconDescriptions) {
    const result = await generateSingleIcon(description, {
      style,
      noPadding: noPadding ?? defaultOptions?.noPadding,
      quality: defaultOptions?.quality,
    });
    results.set(key, result);

    // Small delay between requests to avoid overwhelming the API
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  return results;
}

/**
 * Get fallback icon for failed generations
 */
export function getFallbackIcon(): string {
  return generateFallbackIcon();
}
