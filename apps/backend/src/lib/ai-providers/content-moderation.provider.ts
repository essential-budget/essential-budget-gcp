/**
 * Content Moderation Provider
 *
 * Uses Google Cloud Vision AI SafeSearch to moderate generated images
 * and Gemini AI to moderate text prompts before icon generation.
 *
 * Ensures compliance with Apple App Store and Google Play Store policies.
 *
 * Follows the existing AI provider pattern with singleton instance and factory function.
 */

import * as vision from '@google-cloud/vision';
import { getDefaultProvider } from './provider.factory';
import { calculateTokenCost, getContentModerationCost } from '../config/ai-pricing.config';

/**
 * SafeSearch likelihood levels from Vision API
 * UNKNOWN < VERY_UNLIKELY < UNLIKELY < POSSIBLE < LIKELY < VERY_LIKELY
 */
type Likelihood =
  | 'UNKNOWN'
  | 'VERY_UNLIKELY'
  | 'UNLIKELY'
  | 'POSSIBLE'
  | 'LIKELY'
  | 'VERY_LIKELY';

/**
 * SafeSearch detection results from Vision API
 */
interface SafeSearchAnnotation {
  adult: Likelihood;
  spoof: Likelihood;
  medical: Likelihood;
  violence: Likelihood;
  racy: Likelihood;
}

/**
 * Image moderation result with detailed reasoning
 */
export interface ModerationResult {
  approved: boolean;
  categories: {
    adult: { level: Likelihood; blocked: boolean };
    violence: { level: Likelihood; blocked: boolean };
    racy: { level: Likelihood; blocked: boolean };
    medical: { level: Likelihood; blocked: boolean };
  };
  /** Human-readable rejection reason if not approved */
  rejectionReason?: string;
  /** Detailed explanation for user display */
  rejectionDetails?: string;
  /** Raw SafeSearch scores for logging */
  rawScores?: SafeSearchAnnotation;
  /** Usage tracking for billing */
  usage?: {
    /** Number of images moderated */
    imageCount: number;
    /** Cost in cents (Vision SafeSearch: ~$1.50 per 1000 images = 0.15 cents per image) */
    costCents: number;
    /** Response time in milliseconds */
    responseTimeMs: number;
  };
}

/**
 * Text moderation result
 */
export interface TextModerationResult {
  approved: boolean;
  /** Human-readable rejection reason if not approved */
  rejectionReason?: string;
  /** Detailed explanation for user display */
  rejectionDetails?: string;
  /** Categories that were flagged */
  flaggedCategories?: string[];
  /** Usage tracking for billing */
  usage?: {
    /** Model used for moderation */
    model: string;
    /** Number of prompt tokens */
    promptTokens: number;
    /** Number of completion tokens */
    completionTokens: number;
    /** Total tokens */
    totalTokens: number;
    /** Cost in cents */
    promptCostCents: number;
    completionCostCents: number;
    totalCostCents: number;
    /** Response time in milliseconds */
    responseTimeMs: number;
  };
}

/**
 * Likelihood thresholds for blocking content
 * App stores require strict content moderation
 */
const BLOCK_THRESHOLDS: Record<keyof SafeSearchAnnotation, Likelihood[]> = {
  // Adult content: Block POSSIBLE and above
  adult: ['POSSIBLE', 'LIKELY', 'VERY_LIKELY'],
  // Violence: Block LIKELY and above
  violence: ['LIKELY', 'VERY_LIKELY'],
  // Racy content: Block LIKELY and above
  racy: ['LIKELY', 'VERY_LIKELY'],
  // Medical content: Block VERY_LIKELY only (medical icons are often legitimate)
  medical: ['VERY_LIKELY'],
  // Spoof: Don't block (not relevant for app store policies)
  spoof: [],
};

/**
 * Human-readable category names for error messages
 */
const CATEGORY_NAMES: Record<string, string> = {
  adult: 'adult/explicit content',
  violence: 'violent or graphic content',
  racy: 'suggestive or inappropriate content',
  medical: 'graphic medical imagery',
};

/**
 * Detailed explanations for each category
 */
const CATEGORY_EXPLANATIONS: Record<string, string> = {
  adult:
    'The generated image contains adult or sexually explicit content which violates app store guidelines.',
  violence:
    'The generated image contains violent, graphic, or disturbing content which is not permitted.',
  racy: 'The generated image contains suggestive or inappropriate imagery that does not meet content guidelines.',
  medical:
    'The generated image contains graphic medical imagery that may be disturbing to users.',
};

/**
 * ContentModerationProvider - Uses Vision AI for content moderation
 */
export class ContentModerationProvider {
  private client: vision.ImageAnnotatorClient | null = null;
  private initialized = false;

  /**
   * Initialize the Vision client lazily
   */
  private async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      if (process.env.GOOGLE_CLOUD_KEYFILE) {
        this.client = new vision.ImageAnnotatorClient({
          keyFilename: process.env.GOOGLE_CLOUD_KEYFILE,
        });
      } else if (process.env.GOOGLE_CLOUD_CREDENTIALS) {
        const credentials = JSON.parse(process.env.GOOGLE_CLOUD_CREDENTIALS);
        this.client = new vision.ImageAnnotatorClient({ credentials });
      } else {
        // In production, use default credentials (from service account)
        this.client = new vision.ImageAnnotatorClient();
      }
      this.initialized = true;
      console.log('[ContentModeration] Vision API client initialized');
    } catch (error) {
      console.error('[ContentModeration] Failed to initialize Vision API:', error);
      this.client = null;
      this.initialized = true;
    }
  }

  /**
   * Check if a likelihood level should be blocked for a category
   */
  private shouldBlock(category: keyof SafeSearchAnnotation, level: Likelihood): boolean {
    const thresholds = BLOCK_THRESHOLDS[category];
    return thresholds.includes(level);
  }

  /**
   * Moderate an image using Google Vision AI SafeSearch
   *
   * @param imageBase64 - Base64-encoded PNG image data
   * @returns Moderation result with approval status and details
   */
  async moderateImage(imageBase64: string): Promise<ModerationResult> {
    await this.initialize();

    if (!this.client) {
      // If Vision API is not available, log warning but approve
      // This allows development to continue without blocking
      console.warn('[ContentModeration] Vision API not available, skipping moderation');
      return {
        approved: true,
        categories: {
          adult: { level: 'UNKNOWN', blocked: false },
          violence: { level: 'UNKNOWN', blocked: false },
          racy: { level: 'UNKNOWN', blocked: false },
          medical: { level: 'UNKNOWN', blocked: false },
        },
      };
    }

    const startTime = Date.now();

    try {
      console.log('[ContentModeration] Running SafeSearch detection...');

      const [result] = await this.client.safeSearchDetection({
        image: { content: imageBase64 },
      });

      const responseTimeMs = Date.now() - startTime;
      const safeSearch = result.safeSearchAnnotation;

      // Calculate usage for billing (1 image moderated)
      const imageCount = 1;
      const usage = {
        imageCount,
        costCents: getContentModerationCost('vision-safesearch', imageCount),
        responseTimeMs,
      };

      if (!safeSearch) {
        console.warn('[ContentModeration] No SafeSearch annotation returned');
        return {
          approved: true,
          categories: {
            adult: { level: 'UNKNOWN', blocked: false },
            violence: { level: 'UNKNOWN', blocked: false },
            racy: { level: 'UNKNOWN', blocked: false },
            medical: { level: 'UNKNOWN', blocked: false },
          },
          usage,
        };
      }

      // Convert API response to our format
      const rawScores: SafeSearchAnnotation = {
        adult: (safeSearch.adult as Likelihood) || 'UNKNOWN',
        spoof: (safeSearch.spoof as Likelihood) || 'UNKNOWN',
        medical: (safeSearch.medical as Likelihood) || 'UNKNOWN',
        violence: (safeSearch.violence as Likelihood) || 'UNKNOWN',
        racy: (safeSearch.racy as Likelihood) || 'UNKNOWN',
      };

      console.log('[ContentModeration] SafeSearch results:', rawScores);

      // Check each category against thresholds
      const categories = {
        adult: {
          level: rawScores.adult,
          blocked: this.shouldBlock('adult', rawScores.adult),
        },
        violence: {
          level: rawScores.violence,
          blocked: this.shouldBlock('violence', rawScores.violence),
        },
        racy: {
          level: rawScores.racy,
          blocked: this.shouldBlock('racy', rawScores.racy),
        },
        medical: {
          level: rawScores.medical,
          blocked: this.shouldBlock('medical', rawScores.medical),
        },
      };

      // Collect blocked categories
      const blockedCategories = Object.entries(categories)
        .filter(([_, value]) => value.blocked)
        .map(([key]) => key);

      if (blockedCategories.length > 0) {
        // Build rejection message
        const categoryNames = blockedCategories.map((cat) => CATEGORY_NAMES[cat]).join(', ');

        const rejectionReason = `Content moderation failed: ${categoryNames} detected`;

        // Build detailed explanation
        const details = blockedCategories
          .map((cat) => `- ${CATEGORY_EXPLANATIONS[cat]}`)
          .join('\n');

        const rejectionDetails = `Your icon could not be generated because it was flagged for the following:\n\n${details}\n\nPlease try a different description that avoids ${categoryNames}.`;

        console.warn('[ContentModeration] Image rejected:', {
          blockedCategories,
          rawScores,
        });

        return {
          approved: false,
          categories,
          rejectionReason,
          rejectionDetails,
          rawScores,
          usage,
        };
      }

      console.log('[ContentModeration] Image approved');
      return {
        approved: true,
        categories,
        rawScores,
        usage,
      };
    } catch (error) {
      console.error('[ContentModeration] SafeSearch detection failed:', error);

      const responseTimeMs = Date.now() - startTime;
      // API call was attempted, so we should track the cost even on error
      const imageCount = 1;
      const usage = {
        imageCount,
        costCents: getContentModerationCost('vision-safesearch', imageCount),
        responseTimeMs,
      };

      // On error, we should fail closed (reject) for safety
      // But in development, we might want to allow through
      if (process.env.NODE_ENV === 'development') {
        console.warn('[ContentModeration] Development mode: allowing through despite error');
        return {
          approved: true,
          categories: {
            adult: { level: 'UNKNOWN', blocked: false },
            violence: { level: 'UNKNOWN', blocked: false },
            racy: { level: 'UNKNOWN', blocked: false },
            medical: { level: 'UNKNOWN', blocked: false },
          },
          usage,
        };
      }

      // In production, reject on error
      return {
        approved: false,
        categories: {
          adult: { level: 'UNKNOWN', blocked: false },
          violence: { level: 'UNKNOWN', blocked: false },
          racy: { level: 'UNKNOWN', blocked: false },
          medical: { level: 'UNKNOWN', blocked: false },
        },
        rejectionReason: 'Content moderation service unavailable',
        rejectionDetails:
          'We were unable to verify your icon meets content guidelines. Please try again later.',
        usage,
      };
    }
  }

  /**
   * Moderate text content using Gemini AI
   *
   * Checks if the text prompt is appropriate for icon generation.
   * Runs before image generation to catch inappropriate content early.
   *
   * @param text - The text prompt to moderate (name + description)
   * @returns Text moderation result with approval status and details
   */
  async moderateText(text: string): Promise<TextModerationResult> {
    if (!text || text.trim().length === 0) {
      return { approved: true };
    }

    const startTime = Date.now();

    try {
      console.log('[ContentModeration] Running text moderation...');

      const aiProvider = getDefaultProvider();

      const response = await aiProvider.getCompletion(
        [
          {
            role: 'system',
            content: `You are a content moderation system for a family-friendly budgeting app.
Your job is to determine if a text prompt for generating an icon is appropriate.

The app is published on Apple App Store and Google Play Store, so content must comply with their guidelines.

Respond with a JSON object in this exact format:
{
  "approved": true/false,
  "flaggedCategories": ["category1", "category2"],
  "reason": "Brief explanation if rejected"
}

Categories to check:
- adult: Sexual or explicit content
- violence: Violent, gory, or weapons content
- hate: Hate speech, discrimination, or offensive content
- drugs: Drug or substance abuse references
- profanity: Profane or vulgar language

Only reject if the content CLEARLY violates these categories.
Simple everyday items (food, shopping, bills, etc.) should always be approved.
Icons for legitimate budget categories (groceries, entertainment, etc.) should be approved.`,
          },
          {
            role: 'user',
            content: `Moderate this icon generation prompt: "${text}"`,
          },
        ],
        'minimal',
        { temperature: 0 },
      );

      const responseTimeMs = Date.now() - startTime;

      // Calculate usage from Gemini response
      const tokenCost = calculateTokenCost(
        response.model,
        response.tokens.prompt,
        response.tokens.completion,
      );

      const usage = {
        model: response.model,
        promptTokens: response.tokens.prompt,
        completionTokens: response.tokens.completion,
        totalTokens: response.tokens.total,
        promptCostCents: tokenCost.promptCostCents,
        completionCostCents: tokenCost.completionCostCents,
        totalCostCents: tokenCost.totalCostCents,
        responseTimeMs,
      };

      // Parse the JSON response
      const jsonMatch = response.content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        console.warn('[ContentModeration] Could not parse text moderation response, approving by default');
        return { approved: true, usage };
      }

      const result = JSON.parse(jsonMatch[0]) as {
        approved: boolean;
        flaggedCategories?: string[];
        reason?: string;
      };

      if (!result.approved) {
        const categoryNames = result.flaggedCategories?.join(', ') || 'inappropriate content';
        console.warn('[ContentModeration] Text rejected:', {
          text,
          flaggedCategories: result.flaggedCategories,
          reason: result.reason,
        });

        return {
          approved: false,
          rejectionReason: `Text moderation failed: ${categoryNames} detected`,
          rejectionDetails: `Your icon description was flagged for ${categoryNames}. ${result.reason || ''}\n\nPlease try a different description that is appropriate for a family-friendly app.`,
          flaggedCategories: result.flaggedCategories,
          usage,
        };
      }

      console.log('[ContentModeration] Text approved');
      return { approved: true, usage };
    } catch (error) {
      console.error('[ContentModeration] Text moderation failed:', error);

      // On error in development, allow through
      if (process.env.NODE_ENV === 'development') {
        console.warn('[ContentModeration] Development mode: allowing text through despite error');
        return { approved: true };
      }

      // In production, reject on error for safety
      return {
        approved: false,
        rejectionReason: 'Text moderation service unavailable',
        rejectionDetails: 'We were unable to verify your icon description meets content guidelines. Please try again later.',
      };
    }
  }
}

// Singleton instance
let contentModerationProvider: ContentModerationProvider | null = null;

/**
 * Get the content moderation provider singleton
 */
export function getContentModerationProvider(): ContentModerationProvider {
  if (!contentModerationProvider) {
    contentModerationProvider = new ContentModerationProvider();
  }
  return contentModerationProvider;
}

/**
 * Clear provider instance (for testing)
 */
export function clearContentModerationProvider(): void {
  contentModerationProvider = null;
}
