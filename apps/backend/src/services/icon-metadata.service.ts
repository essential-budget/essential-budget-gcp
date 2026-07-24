/**
 * Icon Metadata Suggestion Service
 *
 * Uses AI to suggest category and tags for icons based on their name and description.
 * When an image is provided, uses vision to describe the actual generated icon.
 */

import { getDefaultProvider } from '../lib/ai-providers';
import { getAIModelForFeature } from '../lib/config/ai-model-policy.config';
import {
  buildIconMetadataMessages,
  createIconMetadataFallback,
  ICON_METADATA_MAX_OUTPUT_TOKENS,
  ICON_METADATA_REASONING_LEVEL,
  ICON_METADATA_RESPONSE_SCHEMA,
  ICON_METADATA_TEMPERATURE,
  parseIconMetadataResponse,
} from './icon-metadata.core';

export const iconMetadataDeps = {
  getProvider: getDefaultProvider,
  now: Date.now,
};

export interface IconMetadataSuggestion {
  category: string;
  tags: string[];
  /** Expanded visual description that can be modified to generate variations */
  expandedDescription: string;
  /** AI usage info for billing */
  usage?: {
    model: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    responseTimeMs?: number;
    /** Whether vision was used (image was provided) */
    usedVision: boolean;
  };
}

/**
 * Suggest category and tags for an icon based on its name, description, and optionally the generated image
 *
 * @param name - The icon name (e.g., "Coffee Shop")
 * @param description - The icon description (e.g., "A coffee cup with steam")
 * @param imageBase64 - Optional base64-encoded PNG of the generated icon (for accurate visual description)
 * @returns Suggested category and tags
 */
export async function suggestIconMetadata(
  name: string,
  description: string,
  imageBase64?: string,
): Promise<IconMetadataSuggestion> {
  const provider = iconMetadataDeps.getProvider();
  const messages = buildIconMetadataMessages(name, description, imageBase64);
  const featureId = imageBase64 ? 'icon-metadata-vision' : 'icon-metadata-text';

  try {
    const startTime = iconMetadataDeps.now();
    const response = await provider.getCompletion(
      messages,
      ICON_METADATA_REASONING_LEVEL, // Use low reasoning level for simple classification
      {
        model: getAIModelForFeature(featureId),
        // Low temperature for consistent results.
        temperature: ICON_METADATA_TEMPERATURE,
        maxOutputTokens: ICON_METADATA_MAX_OUTPUT_TOKENS,
        responseSchema: ICON_METADATA_RESPONSE_SCHEMA,
      },
    );
    const responseTimeMs = iconMetadataDeps.now() - startTime;
    const { suggestion } = parseIconMetadataResponse(
      response.content,
      description,
    );

    return {
      ...suggestion,
      usage: {
        model: response.model,
        promptTokens: response.tokens.prompt,
        completionTokens: response.tokens.completion,
        totalTokens: response.tokens.total,
        responseTimeMs,
        usedVision: !!imageBase64,
      },
    };
  } catch (error) {
    console.error('[IconMetadataService] Error suggesting metadata:', error);
    // Return sensible defaults on error
    return createIconMetadataFallback(name, description);
  }
}
