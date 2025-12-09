/**
 * Background Image Generation Service
 *
 * Generates theme background images using AI (Imagen).
 * Optimizes output with sharp for minimal file size.
 */

import sharp from 'sharp';
import { getImageGenerationProvider } from '../lib/ai-providers/image-generation.provider';

export interface BackgroundGenerationResult {
  success: boolean;
  imageData?: string; // Base64-encoded JPEG
  error?: string;
  moderationRejection?: boolean;
  // Cost tracking (from Imagen provider)
  model?: string;
  imageCount?: number;
  costCents?: number;
  responseTimeMs?: number;
}

/**
 * System prompt for background generation with inline moderation
 */
const BACKGROUND_SYSTEM_PROMPT = `Create a subtle background image for a budget tracking app.

CONTENT POLICY (STRICT):
Before generating, evaluate the description. REFUSE if it contains:
- Sexual or adult content
- Violence, gore, or weapons
- Hate symbols or discriminatory content
- Copyrighted characters, logos, or trademarks
- Real people's names or faces
- Illegal activities or drug references

APPROVED CONTENT:
- Abstract patterns, gradients, textures
- Nature scenes (landscapes, oceans, forests, sky)
- Geometric shapes and designs
- Generic objects (not trademarked)
- Financial/budget-related imagery (coins, charts, piggy banks)

IMAGE REQUIREMENTS:
- Subtle, non-distracting background for app UI
- Should work well behind text and UI elements
- Avoid busy patterns that reduce text readability
- Keep visual weight low to not compete with UI
- Ensure good contrast potential for overlaid text`;

/**
 * Build the full prompt for background generation
 */
function buildBackgroundPrompt(
  description: string,
  variant: 'light' | 'dark',
  imageType: 'header' | 'tab_bar',
): string {
  const variantGuidance =
    variant === 'light'
      ? 'Light mode: use light, bright colors. Whites, light grays, pastels.'
      : 'Dark mode: use dark, muted colors. Dark grays, deep blues, low brightness.';

  const positionGuidance =
    imageType === 'header'
      ? 'Top of screen, toolbar/header area.'
      : 'Bottom of screen, tab bar area.';

  return `${BACKGROUND_SYSTEM_PROMPT}

USER DESCRIPTION: "${description}"
VARIANT: ${variantGuidance}
POSITION: ${positionGuidance}

Generate a wide background image (16:9 aspect) that matches this description.`;
}

/**
 * Optimize image to max 50KB
 */
async function optimizeBackgroundImage(base64Data: string): Promise<string> {
  const buffer = Buffer.from(base64Data, 'base64');

  let quality = 80;
  let optimized = await sharp(buffer).jpeg({ quality }).toBuffer();

  // Reduce quality until under 50KB
  while (optimized.length > 50 * 1024 && quality > 30) {
    quality -= 10;
    optimized = await sharp(buffer).jpeg({ quality }).toBuffer();
  }

  return optimized.toString('base64');
}

/**
 * Generate a single background image
 *
 * @param description - What the background should look like
 * @param variant - 'light' or 'dark' mode
 * @param imageType - 'header' or 'tab_bar' placement
 */
export async function generateBackgroundImage(
  description: string,
  variant: 'light' | 'dark',
  imageType: 'header' | 'tab_bar',
): Promise<BackgroundGenerationResult> {
  const provider = getImageGenerationProvider();
  const prompt = buildBackgroundPrompt(description, variant, imageType);

  try {
    console.log(`[BackgroundGeneration] Generating ${variant} ${imageType}: "${description}"`);

    // Generate with Imagen (16:9 aspect for backgrounds)
    const imageResult = await provider.generateBackground(prompt, '16:9');

    // Extract cost info from provider
    const costInfo = {
      model: imageResult.model,
      imageCount: imageResult.imageCount,
      costCents: imageResult.costCents,
      responseTimeMs: imageResult.responseTimeMs,
    };

    // Check for moderation rejection
    if (imageResult.error?.includes('MODERATION_REJECTED')) {
      console.warn(`[BackgroundGeneration] Moderation rejected: "${description}"`);
      return {
        success: false,
        error: imageResult.error,
        moderationRejection: true,
        ...costInfo,
      };
    }

    if (!imageResult.success || imageResult.images.length === 0) {
      return {
        success: false,
        error: imageResult.error || 'Image generation failed',
        ...costInfo,
      };
    }

    // Optimize the image
    const optimizedImage = await optimizeBackgroundImage(imageResult.images[0]);

    console.log(`[BackgroundGeneration] Successfully generated ${variant} ${imageType}`);
    return {
      success: true,
      imageData: optimizedImage,
      ...costInfo,
    };
  } catch (error) {
    console.error(`[BackgroundGeneration] Error:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Generate all four background variants for a theme
 *
 * @param description - Base description for all backgrounds
 * @returns Map of variant/type -> result
 */
export async function generateAllBackgrounds(
  description: string,
): Promise<
  Map<
    string,
    BackgroundGenerationResult
  >
> {
  const results = new Map<string, BackgroundGenerationResult>();
  const variants: Array<['light' | 'dark', 'header' | 'tab_bar']> = [
    ['light', 'header'],
    ['light', 'tab_bar'],
    ['dark', 'header'],
    ['dark', 'tab_bar'],
  ];

  for (const [variant, imageType] of variants) {
    const key = `${variant}_${imageType}`;
    const result = await generateBackgroundImage(description, variant, imageType);
    results.set(key, result);

    // Small delay between requests
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  return results;
}
