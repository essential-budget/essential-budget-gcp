/**
 * Mock Content Moderation Provider for Testing
 *
 * Returns predefined responses for integration tests without calling external APIs.
 * Supports trigger words/patterns to test rejection scenarios.
 *
 * Usage in tests:
 * - Normal content: approved
 * - Text containing "MOCK_TOXIC": rejected for toxic content
 * - Text containing "MOCK_SEXUAL": rejected for sexual content
 * - Text containing "MOCK_VIOLENCE": rejected for violent content
 * - Image base64 starting with "MOCK_ADULT": rejected for adult content
 * - Image base64 starting with "MOCK_VIOLENT": rejected for violent content
 * - Image base64 starting with "MOCK_HAS_TEXT": text detected (triggers retry)
 * - Image base64 starting with "MOCK_HAS_WORDS": text detected (triggers retry)
 */

import type {
  ModerationResult,
  TextModerationResult,
} from './content-moderation.provider';

/**
 * Trigger patterns for text moderation rejection
 */
const TEXT_REJECTION_TRIGGERS: Record<
  string,
  { category: string; reason: string }
> = {
  MOCK_TOXIC: {
    category: 'Toxic (95%)',
    reason: 'Content flagged for toxic language',
  },
  MOCK_SEXUAL: {
    category: 'Sexual (90%)',
    reason: 'Content flagged for sexual content',
  },
  MOCK_VIOLENCE: {
    category: 'Violent (88%)',
    reason: 'Content flagged for violent content',
  },
  MOCK_PROFANITY: {
    category: 'Profanity (92%)',
    reason: 'Content flagged for profanity',
  },
  MOCK_INSULT: {
    category: 'Insult (85%)',
    reason: 'Content flagged for insulting content',
  },
};

/**
 * Trigger patterns for image moderation rejection
 */
const IMAGE_REJECTION_TRIGGERS: Record<
  string,
  { category: 'adult' | 'violence' | 'racy' | 'medical'; level: string }
> = {
  MOCK_ADULT: { category: 'adult', level: 'VERY_LIKELY' },
  MOCK_VIOLENT: { category: 'violence', level: 'VERY_LIKELY' },
  MOCK_RACY: { category: 'racy', level: 'LIKELY' },
  MOCK_MEDICAL: { category: 'medical', level: 'VERY_LIKELY' },
};

/**
 * Trigger patterns for text detection in images
 * Use these prefixes in base64 strings to simulate text detection
 */
const TEXT_DETECTION_TRIGGERS: Record<string, string[]> = {
  MOCK_HAS_TEXT: ['ABC', 'Label', 'Text'],
  MOCK_HAS_WORDS: ['Hello', 'World'],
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
 * Mock Content Moderation Provider
 *
 * Provides deterministic moderation responses for testing.
 * Use trigger words (MOCK_TOXIC, MOCK_ADULT, etc.) to test rejection paths.
 */
export class MockContentModerationProvider {
  /**
   * Moderate text content (mock implementation)
   *
   * @param text - The text to moderate
   * @returns Mock moderation result based on trigger words
   */
  async moderateText(text: string): Promise<TextModerationResult> {
    if (!text || text.trim().length === 0) {
      return { approved: true };
    }

    const startTime = Date.now();
    const upperText = text.toUpperCase();

    // Check for trigger patterns
    for (const [trigger, config] of Object.entries(TEXT_REJECTION_TRIGGERS)) {
      if (upperText.includes(trigger)) {
        console.log(
          `[MockModeration] Text rejected: trigger "${trigger}" found`,
        );

        return {
          approved: false,
          rejectionReason: config.reason,
          rejectionDetails: `Your text was flagged for potentially inappropriate content. Please try different wording.`,
          flaggedCategories: [config.category],
          usage: {
            api: 'mock-natural-language',
            costCents: 0,
            responseTimeMs: Date.now() - startTime,
          },
        };
      }
    }

    console.log('[MockModeration] Text approved');
    return {
      approved: true,
      usage: {
        api: 'mock-natural-language',
        costCents: 0,
        responseTimeMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Moderate an image (mock implementation)
   *
   * @param imageBase64 - Base64-encoded image data
   * @returns Mock moderation result based on trigger patterns in the base64 string
   */
  async moderateImage(imageBase64: string): Promise<ModerationResult> {
    const startTime = Date.now();

    type Likelihood =
      | 'UNKNOWN'
      | 'VERY_UNLIKELY'
      | 'UNLIKELY'
      | 'POSSIBLE'
      | 'LIKELY'
      | 'VERY_LIKELY';

    // Default approved categories
    const defaultCategories: Record<
      'adult' | 'violence' | 'racy' | 'medical',
      { level: Likelihood; blocked: boolean }
    > = {
      adult: { level: 'VERY_UNLIKELY', blocked: false },
      violence: { level: 'VERY_UNLIKELY', blocked: false },
      racy: { level: 'VERY_UNLIKELY', blocked: false },
      medical: { level: 'VERY_UNLIKELY', blocked: false },
    };

    // Check for trigger patterns at start of base64 string
    for (const [trigger, config] of Object.entries(IMAGE_REJECTION_TRIGGERS)) {
      if (imageBase64.startsWith(trigger)) {
        console.log(
          `[MockModeration] Image rejected: trigger "${trigger}" found`,
        );

        // Create categories with the flagged one updated
        const categories = { ...defaultCategories };
        categories[config.category] = {
          level: config.level as Likelihood,
          blocked: true,
        };

        const categoryName = CATEGORY_NAMES[config.category];

        return {
          approved: false,
          categories,
          rejectionReason: `Content moderation failed: ${categoryName} detected`,
          rejectionDetails: `Your icon could not be generated because it was flagged for ${categoryName}. Please try a different description.`,
          rawScores: {
            adult: categories.adult.level,
            violence: categories.violence.level,
            racy: categories.racy.level,
            medical: categories.medical.level,
            spoof: 'VERY_UNLIKELY',
          },
          usage: {
            imageCount: 1,
            costCents: 0,
            responseTimeMs: Date.now() - startTime,
          },
        };
      }
    }

    console.log('[MockModeration] Image approved');
    return {
      approved: true,
      categories: defaultCategories,
      rawScores: {
        adult: 'VERY_UNLIKELY',
        violence: 'VERY_UNLIKELY',
        racy: 'VERY_UNLIKELY',
        medical: 'VERY_UNLIKELY',
        spoof: 'VERY_UNLIKELY',
      },
      usage: {
        imageCount: 1,
        costCents: 0,
        responseTimeMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Detect text in an image (mock implementation)
   *
   * @param imageBase64 - Base64-encoded image data
   * @returns Mock text detection result based on trigger patterns in the base64 string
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
    const startTime = Date.now();

    // Check for trigger patterns at start of base64 string
    for (const [trigger, texts] of Object.entries(TEXT_DETECTION_TRIGGERS)) {
      if (imageBase64.startsWith(trigger)) {
        console.log(
          `[MockModeration] Text detected: trigger "${trigger}" found`,
        );

        return {
          hasText: true,
          detectedTexts: texts,
          usage: {
            imageCount: 1,
            costCents: 0,
            responseTimeMs: Date.now() - startTime,
          },
        };
      }
    }

    console.log('[MockModeration] No text detected in image');
    return {
      hasText: false,
      detectedTexts: [],
      usage: {
        imageCount: 1,
        costCents: 0,
        responseTimeMs: Date.now() - startTime,
      },
    };
  }

  /**
   * Combined moderation: SafeSearch + Text Detection (mock implementation)
   *
   * @param imageBase64 - Base64-encoded image data
   * @returns Combined mock result for both moderation and text detection
   */
  async moderateImageWithTextDetection(imageBase64: string): Promise<{
    moderation: ModerationResult;
    textDetection: {
      hasText: boolean;
      detectedTexts: string[];
    };
  }> {
    // Run both checks (they're independent in mock)
    const moderation = await this.moderateImage(imageBase64);
    const textDetection = await this.detectText(imageBase64);

    return {
      moderation,
      textDetection: {
        hasText: textDetection.hasText,
        detectedTexts: textDetection.detectedTexts,
      },
    };
  }
}

// Singleton instance
let mockModerationProvider: MockContentModerationProvider | null = null;

/**
 * Get the mock content moderation provider singleton
 */
export function getMockContentModerationProvider(): MockContentModerationProvider {
  if (!mockModerationProvider) {
    mockModerationProvider = new MockContentModerationProvider();
  }
  return mockModerationProvider;
}

/**
 * Clear provider instance (for testing)
 */
export function clearMockContentModerationProvider(): void {
  mockModerationProvider = null;
}
