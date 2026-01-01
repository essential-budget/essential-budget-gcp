/**
 * Gemini Provider (Vertex AI)
 *
 * Implementation of AIProvider for Google's Gemini models via Vertex AI.
 * Supports regional endpoints for data residency compliance.
 */

import { GoogleGenAI } from '@google/genai';
import AI_BACKEND_CONFIG, { getGeminiModel } from '../config/ai.config';
import { getModelMaxOutputTokens } from '../config/ai-pricing.config';
import {
  AIProvider,
  type AIMessage,
  type AIResponse,
  type CompletionConfig,
  type ReasoningLevel,
} from './base.provider';
import { withRetry } from './retry';

export class GeminiProvider extends AIProvider {
  readonly providerId = 'gemini';
  private client: GoogleGenAI | null = null;

  constructor() {
    super();
    this.initializeClient();
  }

  /**
   * Initialize Vertex AI Client (Regional - us-central1 for data residency compliance)
   */
  private initializeClient(): void {
    if (AI_BACKEND_CONFIG.gcp.projectId && AI_BACKEND_CONFIG.gcp.location) {
      this.client = new GoogleGenAI({
        vertexai: true,
        project: AI_BACKEND_CONFIG.gcp.projectId,
        location: AI_BACKEND_CONFIG.gcp.location,
      });
    } else {
      console.warn(
        '[GeminiProvider] GCP Project/Location not configured - AI features will not work',
      );
    }
  }

  /**
   * Get model name for reasoning level
   */
  getModelForLevel(level: ReasoningLevel): string {
    return getGeminiModel(level);
  }

  /**
   * Get completion from Gemini via Vertex AI
   *
   * Includes automatic retry (once) for transient errors like rate limits or timeouts.
   * Permanent errors (auth, permissions) fail immediately without retry.
   */
  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    config?: CompletionConfig,
  ): Promise<AIResponse> {
    if (!this.client) {
      throw new Error(
        '[GeminiProvider] Vertex AI Client not configured. Check GCP_PROJECT_ID and GCP_LOCATION.',
      );
    }

    const model = this.getModelForLevel(level);
    console.log(`[GeminiProvider] Starting completion with model: ${model}`);

    // Separate system message from conversation messages
    const systemMessage = messages.find((m) => m.role === 'system');
    const conversationMessages = messages.filter((m) => m.role !== 'system');

    // Convert messages to Gemini format (with optional image support)
    const contents = conversationMessages.map((msg) => {
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        { text: msg.content },
      ];

      // Add image part if provided (for vision capabilities)
      if (msg.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: msg.imageMimeType || 'image/png',
            data: msg.imageBase64,
          },
        });
      }

      return {
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts,
      };
    });

    // Build generation config
    const effectiveTemperature =
      config?.temperature ?? this.getDefaultTemperature(level);
    const maxOutputTokens = getModelMaxOutputTokens(model);
    const generationConfig: Record<string, unknown> = {
      temperature: effectiveTemperature,
      maxOutputTokens,
      responseMimeType: 'application/json', // Required for JSON output
      systemInstruction: systemMessage?.content, // @google/genai SDK uses string format
    };

    // Add structured schema validation if provided (premium users)
    if (config?.responseSchema) {
      generationConfig.responseSchema = config.responseSchema;
      console.log('[GeminiProvider] Using structured outputs with responseSchema');
    }

    // Wrap the Vertex AI call with retry logic
    const startTime = Date.now();
    const retryResult = await withRetry(
      async () => {
        const result = await this.client!.models.generateContent({
          model,
          contents,
          config: generationConfig,
        });
        return result;
      },
      { operationName: 'gemini-completion', logPrefix: '[GeminiProvider]' },
    );

    console.log(
      `[GeminiProvider] Response received in ${Date.now() - startTime}ms`,
    );

    // Handle retry failure - re-throw to maintain existing error contract
    if (!retryResult.success) {
      throw new Error(retryResult.error || 'Gemini completion failed');
    }

    const result = retryResult.result!;

    // Extract finish reason for debugging truncated responses
    const finishReason = result.candidates?.[0]?.finishReason;
    if (finishReason && finishReason !== 'STOP') {
      console.warn(
        `[GeminiProvider] Non-standard finish reason: ${finishReason}`,
      );
    }

    // Extract usage metadata
    const usage = result.usageMetadata;

    // Log if response seems short relative to limit
    const outputTokens = usage?.candidatesTokenCount || 0;
    if (outputTokens > 0 && outputTokens < maxOutputTokens * 0.5) {
      console.log(
        `[GeminiProvider] Output tokens (${outputTokens}) well below limit (${maxOutputTokens}), finishReason: ${finishReason || 'unknown'}`,
      );
    }

    return {
      content: result.text || '',
      tokens: {
        prompt: usage?.promptTokenCount || 0,
        completion: usage?.candidatesTokenCount || 0,
        total:
          (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
      },
      provider: this.providerId,
      model,
      temperature: effectiveTemperature,
      finishReason,
    };
  }

  /**
   * Get default temperature based on reasoning level
   *
   * TEMPERATURE SCALE (Gemini default if not specified: 1.0):
   * 0.0   = Most deterministic - always picks highest probability
   *         Risk: Repetitive loops, ignores nuance
   * 0.1-0.2 = Very deterministic - minimal variation
   *         Risk: May miss edge cases, too rigid
   * 0.3-0.4 = Structured consistency with flexibility
   *         Sweet spot for JSON/data generation
   * 0.5-0.6 = Balanced - some creativity
   * 0.7-0.9 = Moderate creativity - good for general tasks
   * 1.0   = Gemini default - high variability
   *         Risk: Inconsistent structure, unpredictable
   * 1.5-2.0 = Maximum randomness - very creative
   *         Risk: May ignore instructions, chaotic output
   */
  protected getDefaultTemperature(_level: ReasoningLevel): number {
    // Default moderate temperature for general tasks
    return 0.7;
  }
}
