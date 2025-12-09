/**
 * Image Generation Provider
 *
 * Uses Google's Imagen API for high-quality image generation.
 * Separate from text generation to maintain single responsibility.
 */

import { GoogleGenAI, PersonGeneration, SafetyFilterLevel } from '@google/genai';
import AI_BACKEND_CONFIG from '../config/ai.config';
import { getImageGenerationCost } from '../config/ai-pricing.config';

export interface ImageGenerationConfig {
  numberOfImages?: number;
  aspectRatio?: '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
  personGeneration?: PersonGeneration;
}

export interface ImageGenerationResult {
  success: boolean;
  images: string[]; // Base64-encoded PNG data
  error?: string;
  // Cost tracking
  model?: string;
  imageCount?: number;
  costCents?: number; // Total cost in cents
  responseTimeMs?: number;
}

// Available Imagen models
type ImagenModel =
  | 'imagen-4.0-fast-generate-001'
  | 'imagen-4.0-generate-001'
  | 'imagen-4.0-ultra-generate-001';

/**
 * Quality levels that map to Imagen models
 * Exported for use by services
 */
export type ImagenQuality = 'fast' | 'standard' | 'high';

/**
 * Map quality levels to Imagen models
 */
const QUALITY_TO_MODEL: Record<ImagenQuality, ImagenModel> = {
  fast: 'imagen-4.0-fast-generate-001',
  standard: 'imagen-4.0-generate-001',
  high: 'imagen-4.0-ultra-generate-001',
};

/**
 * ImageGenerationProvider - Uses Imagen for image generation
 */
export class ImageGenerationProvider {
  private client: GoogleGenAI | null = null;

  constructor() {
    this.initializeClient();
  }

  private initializeClient(): void {
    console.log('[ImageGenerationProvider] Initializing with:', {
      projectId: AI_BACKEND_CONFIG.gcp.projectId || '(not set)',
      location: AI_BACKEND_CONFIG.gcp.location || '(not set)',
    });

    if (AI_BACKEND_CONFIG.gcp.projectId && AI_BACKEND_CONFIG.gcp.location) {
      this.client = new GoogleGenAI({
        vertexai: true,
        project: AI_BACKEND_CONFIG.gcp.projectId,
        location: AI_BACKEND_CONFIG.gcp.location,
      });
      console.log('[ImageGenerationProvider] Client initialized successfully');
    } else {
      console.warn(
        '[ImageGenerationProvider] GCP Project/Location not configured - Image generation will not work',
      );
    }
  }

  /**
   * Generate images using Imagen API
   *
   * @param prompt - Description of the image to generate
   * @param model - Imagen model to use (default: fast for icons)
   * @param config - Generation configuration
   */
  async generateImages(
    prompt: string,
    model: ImagenModel = 'imagen-4.0-fast-generate-001',
    config: ImageGenerationConfig = {},
  ): Promise<ImageGenerationResult> {
    if (!this.client) {
      return {
        success: false,
        images: [],
        error: 'Image generation client not configured. Check GCP_PROJECT_ID and GCP_LOCATION.',
      };
    }

    const { numberOfImages = 1, aspectRatio = '1:1', personGeneration = PersonGeneration.DONT_ALLOW } = config;

    // Generate random seed for variation (Imagen uses same output for same prompt without seed)
    const seed = Math.floor(Math.random() * 2147483647);

    try {
      console.log(`[ImageGenerationProvider] Generating ${numberOfImages} image(s) with ${model}, seed=${seed}`);
      const startTime = Date.now();

      const response = await this.client.models.generateImages({
        model,
        prompt,
        config: {
          numberOfImages,
          aspectRatio,
          personGeneration,
          seed,
          // Watermarks must be disabled to use seed for variation
          // These are UI icons, not public content requiring attribution
          addWatermark: false,
          // Enable RAI reason to get detailed rejection explanations
          includeRaiReason: true,
          // Use permissive safety filter - only block clearly harmful content
          safetyFilterLevel: SafetyFilterLevel.BLOCK_ONLY_HIGH,
        },
      });

      const responseTimeMs = Date.now() - startTime;
      console.log(`[ImageGenerationProvider] Response received in ${responseTimeMs}ms`);

      if (!response.generatedImages || response.generatedImages.length === 0) {
        return {
          success: false,
          images: [],
          error: 'No images generated - content may have been filtered',
          model,
          responseTimeMs,
        };
      }

      // Check for RAI-filtered images and return the reason
      for (const img of response.generatedImages) {
        if (img.raiFilteredReason) {
          console.warn(`[ImageGenerationProvider] Image filtered: ${img.raiFilteredReason}`);
          return {
            success: false,
            images: [],
            error: `Content filtered: ${img.raiFilteredReason}. Try a different description.`,
            model,
            responseTimeMs,
          };
        }
      }

      const images = response.generatedImages
        .map((img) => img.image?.imageBytes)
        .filter((bytes): bytes is string => !!bytes);

      const imageCount = images.length;
      const costCents = getImageGenerationCost(model, imageCount);

      return {
        success: true,
        images,
        model,
        imageCount,
        costCents,
        responseTimeMs,
      };
    } catch (error) {
      console.error('[ImageGenerationProvider] Generation failed:', error);
      // Log additional details for debugging
      if (error && typeof error === 'object') {
        console.error('[ImageGenerationProvider] Error details:', {
          name: (error as Error).name,
          message: (error as Error).message,
          stack: (error as Error).stack?.split('\n').slice(0, 3).join('\n'),
        });
      }
      const message = error instanceof Error ? error.message : 'Unknown error';

      // Check for content policy violations
      if (message.includes('SAFETY') || message.includes('blocked')) {
        return {
          success: false,
          images: [],
          error: 'MODERATION_REJECTED: Content violates safety guidelines',
          model,
        };
      }

      return {
        success: false,
        images: [],
        error: message,
        model,
      };
    }
  }

  /**
   * Generate a single icon-sized image (64x64, 1:1 aspect)
   * @param prompt - The prompt describing the icon
   * @param quality - Quality level: 'fast' ($0.02), 'standard' ($0.04), or 'high' ($0.06)
   */
  async generateIcon(prompt: string, quality: ImagenQuality = 'standard'): Promise<ImageGenerationResult> {
    const model = QUALITY_TO_MODEL[quality];
    console.log(`[ImageGenerationProvider] Using model ${model} for quality "${quality}"`);

    return this.generateImages(prompt, model, {
      numberOfImages: 1,
      aspectRatio: '1:1',
      personGeneration: PersonGeneration.ALLOW_ALL,
    });
  }

  /**
   * Generate a background image (wide aspect ratio)
   */
  async generateBackground(
    prompt: string,
    aspectRatio: '16:9' | '4:3' = '16:9',
  ): Promise<ImageGenerationResult> {
    return this.generateImages(prompt, 'imagen-4.0-generate-001', {
      numberOfImages: 1,
      aspectRatio,
      personGeneration: PersonGeneration.DONT_ALLOW,
    });
  }
}

// Singleton instance
let imageGenProvider: ImageGenerationProvider | null = null;

/**
 * Get the image generation provider singleton
 */
export function getImageGenerationProvider(): ImageGenerationProvider {
  if (!imageGenProvider) {
    imageGenProvider = new ImageGenerationProvider();
  }
  return imageGenProvider;
}

/**
 * Clear provider instance (for testing)
 */
export function clearImageGenerationProvider(): void {
  imageGenProvider = null;
}
