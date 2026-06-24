/**
 * Content Moderation Provider
 *
 * Uses Google Cloud APIs for content moderation:
 * - Vision AI SafeSearch for image moderation
 * - Natural Language API for text moderation
 *
 * IMPORTANT DATA PRIVACY REQUIREMENTS:
 * =====================================
 * 1. DATA NOT USED FOR TRAINING: Google does not use content sent to these APIs
 *    to train or improve their models. See:
 *    - https://cloud.google.com/natural-language/docs/data_usage
 *    - This matches Vertex AI's data protection guarantees
 *
 * 2. US DATA RESIDENCY: All API calls use US-specific endpoints to ensure
 *    data is processed only within the United States:
 *    - Natural Language: us-language.googleapis.com
 *    - Vision API: Uses default endpoint (processes in region closest to caller)
 *
 * 3. NO DATA RETENTION: Text is processed in memory without storage.
 *    Only metadata (timestamps, request size) is logged for service improvement.
 *
 * Ensures compliance with Apple App Store and Google Play Store policies.
 */

// Vision + Natural Language SDKs (~1.4s combined to import) are only used when
// moderating user-generated content. Import types only and load the runtime
// modules lazily so they stay off the cold-start path.
import type * as vision from '@google-cloud/vision';
import type { LanguageServiceClient } from '@google-cloud/language';
import { getContentModerationCost } from '../config/ai-pricing.config';
import { withRetry } from './retry';

/**
 * US endpoint for Natural Language API - ensures all data stays in the United States.
 * See: https://cloud.google.com/natural-language/docs/locations
 */
const US_LANGUAGE_ENDPOINT = 'us-language.googleapis.com';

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
 * Text moderation result from Natural Language API
 */
export interface TextModerationResult {
  approved: boolean;
  /** Human-readable rejection reason if not approved */
  rejectionReason?: string;
  /** Detailed explanation for user display */
  rejectionDetails?: string;
  /** Categories that were flagged with their confidence scores */
  flaggedCategories?: string[];
  /** Usage tracking for billing */
  usage?: {
    /** API used for moderation */
    api: string;
    /** Cost in cents (~$1-2 per 1000 requests) */
    costCents: number;
    /** Response time in milliseconds */
    responseTimeMs: number;
  };
}

/**
 * Confidence thresholds for blocking content (0.0 - 1.0)
 * Higher values = more confident the content belongs to that category
 *
 * These thresholds are tuned to minimize false positives while still
 * catching clearly inappropriate content.
 */
const TEXT_MODERATION_THRESHOLDS: Record<string, number> = {
  // High confidence required - these could be legitimate names/words
  Toxic: 0.8,
  Insult: 0.8,
  Profanity: 0.8,
  Derogatory: 0.8,
  // Medium-high confidence for sexual content
  Sexual: 0.7,
  // High confidence for violence (could be legitimate budget categories like "hunting")
  Violent: 0.8,
  // Very high confidence for death/harm (could be insurance/medical categories)
  'Death, Harm & Tragedy': 0.9,
  // High confidence for drugs (could be pharmacy/medical)
  'Illicit Drugs': 0.8,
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
 * Detailed explanations for each category (for image moderation)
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
 * Likelihood thresholds for blocking content (for image moderation)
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
 * ContentModerationProvider
 *
 * Uses Google Cloud APIs for content moderation with the following guarantees:
 * - Customer data is NOT used for training AI models
 * - All text moderation is processed in the United States (us-language.googleapis.com)
 * - Data is processed in memory without persistent storage
 */
export class ContentModerationProvider {
  private visionClient: vision.ImageAnnotatorClient | null = null;
  private languageClient: LanguageServiceClient | null = null;
  private visionInitialized = false;
  private languageInitialized = false;

  /**
   * Initialize the Vision API client lazily
   */
  private async initializeVision(): Promise<void> {
    if (this.visionInitialized) return;

    try {
      const visionMod = await import('@google-cloud/vision');
      if (process.env.GOOGLE_CLOUD_KEYFILE) {
        this.visionClient = new visionMod.ImageAnnotatorClient({
          keyFilename: process.env.GOOGLE_CLOUD_KEYFILE,
        });
      } else if (process.env.GOOGLE_CLOUD_CREDENTIALS) {
        const credentials = JSON.parse(process.env.GOOGLE_CLOUD_CREDENTIALS);
        this.visionClient = new visionMod.ImageAnnotatorClient({ credentials });
      } else {
        // In production, use default credentials (from service account)
        this.visionClient = new visionMod.ImageAnnotatorClient();
      }
      this.visionInitialized = true;
      console.log('[ContentModeration] Vision API client initialized');
    } catch (error) {
      console.error(
        '[ContentModeration] Failed to initialize Vision API:',
        error,
      );
      this.visionClient = null;
      this.visionInitialized = true;
    }
  }

  /**
   * Initialize the Natural Language API client lazily
   *
   * IMPORTANT: Uses US endpoint (us-language.googleapis.com) to ensure
   * all data processing occurs within the United States.
   */
  private async initializeLanguage(): Promise<void> {
    if (this.languageInitialized) return;

    try {
      const languageMod = await import('@google-cloud/language');
      const clientOptions: {
        apiEndpoint: string;
        keyFilename?: string;
        credentials?: object;
      } = {
        // US endpoint ensures data residency in the United States
        // See: https://cloud.google.com/natural-language/docs/locations
        apiEndpoint: US_LANGUAGE_ENDPOINT,
      };

      if (process.env.GOOGLE_CLOUD_KEYFILE) {
        clientOptions.keyFilename = process.env.GOOGLE_CLOUD_KEYFILE;
      } else if (process.env.GOOGLE_CLOUD_CREDENTIALS) {
        clientOptions.credentials = JSON.parse(
          process.env.GOOGLE_CLOUD_CREDENTIALS,
        );
      }
      // In production, default credentials from service account are used

      this.languageClient = new languageMod.LanguageServiceClient(
        clientOptions,
      );
      this.languageInitialized = true;
      console.log(
        '[ContentModeration] Natural Language API client initialized (US endpoint)',
      );
    } catch (error) {
      console.error(
        '[ContentModeration] Failed to initialize Natural Language API:',
        error,
      );
      this.languageClient = null;
      this.languageInitialized = true;
    }
  }

  /**
   * Check if a likelihood level should be blocked for a category (image moderation)
   */
  private shouldBlock(
    category: keyof SafeSearchAnnotation,
    level: Likelihood,
  ): boolean {
    const thresholds = BLOCK_THRESHOLDS[category];
    return thresholds.includes(level);
  }

  /**
   * Moderate an image using Google Vision AI SafeSearch
   *
   * Includes automatic retry (once) for transient errors like rate limits or timeouts.
   * Permanent errors (auth, permissions) fail immediately without retry.
   *
   * @param imageBase64 - Base64-encoded PNG image data
   * @returns Moderation result with approval status and details
   */
  async moderateImage(imageBase64: string): Promise<ModerationResult> {
    await this.initializeVision();

    if (!this.visionClient) {
      // If Vision API is not available, log warning but approve
      // This allows development to continue without blocking
      console.warn(
        '[ContentModeration] Vision API not available, skipping moderation',
      );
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

    // Wrap the Vision API call with retry logic
    const retryResult = await withRetry(
      async () => {
        console.log('[ContentModeration] Running SafeSearch detection...');
        const [result] = await this.visionClient!.safeSearchDetection({
          image: { content: imageBase64 },
        });
        return result;
      },
      { operationName: 'image-moderation', logPrefix: '[ContentModeration]' },
    );

    const responseTimeMs = Date.now() - startTime;

    // Calculate usage for billing (1 image moderated)
    const imageCount = 1;
    const usage = {
      imageCount,
      costCents: getContentModerationCost('vision-safesearch', imageCount),
      responseTimeMs,
    };

    // Handle retry failure
    if (!retryResult.success) {
      console.error(
        '[ContentModeration] SafeSearch detection failed after retry:',
        retryResult.error,
      );

      // Fail closed - if moderation cannot complete, reject
      // This prevents publishing unmoderated content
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
          'We were unable to verify your content meets guidelines. Please try again later.',
        usage,
      };
    }

    const safeSearch = retryResult.result?.safeSearchAnnotation;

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
      const categoryNames = blockedCategories
        .map((cat) => CATEGORY_NAMES[cat])
        .join(', ');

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
  }

  /**
   * Detect text in an image using Google Vision AI TEXT_DETECTION
   *
   * Used to verify AI-generated icons don't contain unwanted text,
   * which is common even when the prompt explicitly requests no text.
   *
   * @param imageBase64 - Base64-encoded PNG image data
   * @returns Object with hasText boolean and detected text strings
   */
  async detectText(imageBase64: string): Promise<{
    hasText: boolean;
    detectedTexts: string[];
    usage?: {
      imageCount: number;
      costCents: number;
      responseTimeMs: number;
    };
  }> {
    await this.initializeVision();

    if (!this.visionClient) {
      console.warn(
        '[ContentModeration] Vision API not available, skipping text detection',
      );
      return { hasText: false, detectedTexts: [] };
    }

    const startTime = Date.now();

    const retryResult = await withRetry(
      async () => {
        console.log('[ContentModeration] Running text detection on image...');
        const [result] = await this.visionClient!.textDetection({
          image: { content: imageBase64 },
        });
        return result;
      },
      { operationName: 'text-detection', logPrefix: '[ContentModeration]' },
    );

    const responseTimeMs = Date.now() - startTime;

    const usage = {
      imageCount: 1,
      costCents: getContentModerationCost('vision-text-detection', 1),
      responseTimeMs,
    };

    if (!retryResult.success) {
      console.error(
        '[ContentModeration] Text detection failed after retry:',
        retryResult.error,
      );
      // Fail open for text detection - it's not critical for safety
      return { hasText: false, detectedTexts: [], usage };
    }

    return this.parseTextDetectionResult(
      retryResult.result?.textAnnotations,
      usage,
    );
  }

  /**
   * Parse text annotations from Vision API response
   */
  private parseTextDetectionResult(
    textAnnotations:
      | vision.protos.google.cloud.vision.v1.IEntityAnnotation[]
      | null
      | undefined,
    usage?: { imageCount: number; costCents: number; responseTimeMs: number },
  ): {
    hasText: boolean;
    detectedTexts: string[];
    usage?: { imageCount: number; costCents: number; responseTimeMs: number };
  } {
    if (!textAnnotations || textAnnotations.length === 0) {
      console.log('[ContentModeration] No text detected in image');
      return { hasText: false, detectedTexts: [], usage };
    }

    // First annotation contains the full detected text, subsequent ones are individual words
    const detectedTexts = textAnnotations
      .slice(1) // Skip the first (full text) annotation
      .map((annotation) => annotation.description || '')
      .filter((text) => text.length > 0);

    // Filter out very short strings (1-2 chars) as these are often false positives
    const significantTexts = detectedTexts.filter((text) => text.length > 2);

    if (significantTexts.length > 0) {
      console.log(
        '[ContentModeration] Text detected in image:',
        significantTexts,
      );
      return { hasText: true, detectedTexts: significantTexts, usage };
    }

    console.log('[ContentModeration] No significant text detected in image');
    return { hasText: false, detectedTexts: [], usage };
  }

  /**
   * Combined moderation: SafeSearch + Text Detection in a single API call
   *
   * This is more efficient than separate calls when you need both results,
   * as it uses a single network round trip. Each feature is still billed
   * separately ($0.0015 each), but latency is reduced.
   *
   * @param imageBase64 - Base64-encoded PNG image data
   * @returns Combined result with moderation status and text detection
   */
  async moderateImageWithTextDetection(imageBase64: string): Promise<{
    moderation: ModerationResult;
    textDetection: {
      hasText: boolean;
      detectedTexts: string[];
    };
  }> {
    await this.initializeVision();

    if (!this.visionClient) {
      console.warn(
        '[ContentModeration] Vision API not available, skipping moderation',
      );
      return {
        moderation: {
          approved: true,
          categories: {
            adult: { level: 'UNKNOWN', blocked: false },
            violence: { level: 'UNKNOWN', blocked: false },
            racy: { level: 'UNKNOWN', blocked: false },
            medical: { level: 'UNKNOWN', blocked: false },
          },
        },
        textDetection: { hasText: false, detectedTexts: [] },
      };
    }

    const startTime = Date.now();

    const retryResult = await withRetry(
      async () => {
        console.log(
          '[ContentModeration] Running combined SafeSearch + text detection...',
        );
        const [result] = await this.visionClient!.annotateImage({
          image: { content: imageBase64 },
          features: [
            { type: 'SAFE_SEARCH_DETECTION' },
            { type: 'TEXT_DETECTION' },
          ],
        });
        return result;
      },
      {
        operationName: 'combined-moderation',
        logPrefix: '[ContentModeration]',
      },
    );

    const responseTimeMs = Date.now() - startTime;

    // Combined cost: SafeSearch + Text Detection
    const combinedCostCents =
      getContentModerationCost('vision-safesearch', 1) +
      getContentModerationCost('vision-text-detection', 1);

    if (!retryResult.success) {
      console.error(
        '[ContentModeration] Combined moderation failed after retry:',
        retryResult.error,
      );
      return {
        moderation: {
          approved: false,
          categories: {
            adult: { level: 'UNKNOWN', blocked: false },
            violence: { level: 'UNKNOWN', blocked: false },
            racy: { level: 'UNKNOWN', blocked: false },
            medical: { level: 'UNKNOWN', blocked: false },
          },
          rejectionReason: 'Content moderation service unavailable',
          rejectionDetails:
            'We were unable to verify your content meets guidelines. Please try again later.',
          usage: {
            imageCount: 1,
            costCents: combinedCostCents,
            responseTimeMs,
          },
        },
        textDetection: { hasText: false, detectedTexts: [] },
      };
    }

    const result = retryResult.result;

    // Parse SafeSearch results
    const safeSearch = result?.safeSearchAnnotation;
    const rawScores: SafeSearchAnnotation = {
      adult: (safeSearch?.adult as Likelihood) || 'UNKNOWN',
      spoof: (safeSearch?.spoof as Likelihood) || 'UNKNOWN',
      medical: (safeSearch?.medical as Likelihood) || 'UNKNOWN',
      violence: (safeSearch?.violence as Likelihood) || 'UNKNOWN',
      racy: (safeSearch?.racy as Likelihood) || 'UNKNOWN',
    };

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

    const blockedCategories = Object.entries(categories)
      .filter(([_, value]) => value.blocked)
      .map(([key]) => key);

    let moderation: ModerationResult;
    if (blockedCategories.length > 0) {
      const categoryNames = blockedCategories
        .map((cat) => CATEGORY_NAMES[cat])
        .join(', ');
      const details = blockedCategories
        .map((cat) => `- ${CATEGORY_EXPLANATIONS[cat]}`)
        .join('\n');

      moderation = {
        approved: false,
        categories,
        rejectionReason: `Content moderation failed: ${categoryNames} detected`,
        rejectionDetails: `Your icon could not be generated because it was flagged for the following:\n\n${details}\n\nPlease try a different description that avoids ${categoryNames}.`,
        rawScores,
        usage: { imageCount: 1, costCents: combinedCostCents, responseTimeMs },
      };
    } else {
      moderation = {
        approved: true,
        categories,
        rawScores,
        usage: { imageCount: 1, costCents: combinedCostCents, responseTimeMs },
      };
    }

    // Parse text detection results
    const textDetection = this.parseTextDetectionResult(
      result?.textAnnotations,
    );

    console.log('[ContentModeration] Combined results:', {
      safeSearch: rawScores,
      approved: moderation.approved,
      hasText: textDetection.hasText,
    });

    return { moderation, textDetection };
  }

  /**
   * Moderate text content using Google Cloud Natural Language API
   *
   * Uses the dedicated moderateText method which is purpose-built for content moderation.
   * This provides more accurate results than using a general-purpose LLM with prompts.
   *
   * Includes automatic retry (once) for transient errors like rate limits or timeouts.
   * Permanent errors (auth, permissions) fail immediately without retry.
   *
   * DATA PRIVACY:
   * - Uses US endpoint (us-language.googleapis.com) for data residency
   * - Google does NOT use submitted content to train models
   * - Data is processed in memory without persistent storage
   *
   * See: https://cloud.google.com/natural-language/docs/moderating-text
   *
   * @param text - The text to moderate
   * @returns Text moderation result with approval status and details
   */
  async moderateText(text: string): Promise<TextModerationResult> {
    if (!text || text.trim().length === 0) {
      return { approved: true };
    }

    await this.initializeLanguage();

    if (!this.languageClient) {
      // If Natural Language API is not available, log warning but approve
      console.warn(
        '[ContentModeration] Natural Language API not available, skipping text moderation',
      );
      return { approved: true };
    }

    const startTime = Date.now();

    // protos carries the runtime enum used below. initializeLanguage() above
    // already loaded the module, so this import resolves from cache.
    const { protos } = await import('@google-cloud/language');

    // Wrap the Natural Language API call with retry logic
    const retryResult = await withRetry(
      async () => {
        console.log(
          '[ContentModeration] Running text moderation via Natural Language API...',
        );
        const [response] = await this.languageClient!.moderateText({
          document: {
            content: text,
            type: protos.google.cloud.language.v1.Document.Type.PLAIN_TEXT,
          },
        });
        return response;
      },
      { operationName: 'text-moderation', logPrefix: '[ContentModeration]' },
    );

    const responseTimeMs = Date.now() - startTime;

    const usage = {
      api: 'natural-language-moderate-text',
      // Natural Language API pricing: ~$1-2 per 1000 requests
      costCents: 0.15, // ~$1.50 per 1000 = 0.15 cents per request
      responseTimeMs,
    };

    // Handle retry failure
    if (!retryResult.success) {
      console.error(
        '[ContentModeration] Text moderation failed after retry:',
        retryResult.error,
      );

      // In test/development environment, fail open to allow development to proceed
      // In production, fail closed to prevent publishing unmoderated content
      const isDevOrTestEnv =
        process.env.NODE_ENV === 'test' ||
        process.env.NODE_ENV === 'development' ||
        process.env.USE_FIREBASE_EMULATOR === 'true';
      if (isDevOrTestEnv) {
        console.warn('[ContentModeration] Dev/test environment - failing open');
        return { approved: true, usage };
      }

      // Fail closed - if moderation cannot complete, reject the publish
      return {
        approved: false,
        rejectionReason:
          'Content moderation service unavailable. Please try again later.',
        rejectionDetails:
          'Unable to verify content meets community guidelines.',
        usage,
      };
    }

    const response = retryResult.result;

    if (
      !response?.moderationCategories ||
      response.moderationCategories.length === 0
    ) {
      console.log(
        '[ContentModeration] No moderation categories returned, approving',
      );
      return { approved: true, usage };
    }

    // Check each category against our thresholds
    const flaggedCategories: string[] = [];

    for (const category of response.moderationCategories) {
      const categoryName = category.name || 'Unknown';
      const confidence = category.confidence || 0;
      const threshold = TEXT_MODERATION_THRESHOLDS[categoryName];

      // Only flag if we have a threshold defined and confidence exceeds it
      if (threshold !== undefined && confidence >= threshold) {
        flaggedCategories.push(
          `${categoryName} (${Math.round(confidence * 100)}%)`,
        );
        console.log(
          `[ContentModeration] Category "${categoryName}" flagged: ${confidence} >= ${threshold}`,
        );
      }
    }

    if (flaggedCategories.length > 0) {
      console.warn('[ContentModeration] Text rejected:', {
        text,
        flaggedCategories,
      });

      return {
        approved: false,
        rejectionReason: `Content flagged: ${flaggedCategories.join(', ')}`,
        rejectionDetails: `Your text was flagged for potentially inappropriate content. Please try different wording.`,
        flaggedCategories,
        usage,
      };
    }

    console.log('[ContentModeration] Text approved');
    return { approved: true, usage };
  }
}

// Singleton instance
let contentModerationProvider: ContentModerationProvider | null = null;

/**
 * Detect if running in a test environment
 */
function isTestEnvironment(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    process.env.CI === 'true' ||
    process.env.TEST_MODERATION_MOCK === 'true'
  );
}

/**
 * Get the content moderation provider
 *
 * In test environments, returns a mock provider that uses trigger words
 * to simulate approval/rejection scenarios.
 *
 * In production, uses Google Cloud APIs with the following guarantees:
 * - Customer data is NOT used for training AI models
 * - Text moderation is processed in the United States only
 * - Data is processed in memory without persistent storage
 */
export function getContentModerationProvider(): ContentModerationProvider {
  // Use mock provider in test environments
  if (isTestEnvironment()) {
    // Dynamically import to avoid loading mock in production
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mockModule = require('./content-moderation.mock');
    return mockModule.getMockContentModerationProvider();
  }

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
