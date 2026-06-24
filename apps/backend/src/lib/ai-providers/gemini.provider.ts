/**
 * Gemini Provider (Gemini Developer API)
 *
 * Implementation of AIProvider for Google's Gemini models via the Gemini
 * Developer API (paid tier). Authenticates with GEMINI_API_KEY.
 *
 * Per Google's Gemini API Terms (https://ai.google.dev/gemini-api/terms) and
 * Data Governance (https://docs.cloud.google.com/gemini/docs/discover/data-governance),
 * paid-tier prompts and responses are NOT used to train Google's models.
 * Data may be transiently processed or cached in any country in which Google
 * or its agents maintain facilities.
 */

import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env';
import { getGeminiModel } from '../config/ai.config';
import { getModelMaxOutputTokens } from '../config/ai-pricing.config';
import {
  AIProvider,
  type AIMessage,
  type AIResponse,
  type CompletionConfig,
  type ReasoningLevel,
} from './base.provider';
import { withRetry } from './retry';

/**
 * Build a token-usage object from the SDK's `usageMetadata` payload.
 *
 * Exported as a pure helper so it can be unit-tested without spinning up a
 * real `GoogleGenAI` client. The shape mirrors the relevant subset of
 * `@google/genai` usageMetadata.
 */
export function buildTokensFromUsage(
  usage:
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      }
    | undefined,
): { prompt: number; completion: number; thinking: number; total: number } {
  const prompt = usage?.promptTokenCount || 0;
  const completion = usage?.candidatesTokenCount || 0;
  const thinking = usage?.thoughtsTokenCount || 0;
  return {
    prompt,
    completion,
    thinking,
    total: prompt + completion + thinking,
  };
}

/**
 * Assemble the generateContent config. Pure and exported for unit tests
 * (same pattern as buildTokensFromUsage).
 *
 * - thinkingBudget caps internal reasoning (billed at the output rate);
 *   used by deterministic extraction tasks like receipt parsing, where
 *   the golden suite observed a stochastic 62,912-token spike.
 * - responseSchema is sent as responseJsonSchema (standard JSON Schema),
 *   NOT the OpenAPI-style responseSchema field: our schemas come from
 *   z.toJSONSchema(), and the OpenAPI field rejects standard keywords it
 *   emits (pattern, anyOf null unions) with a 400. Found live by the
 *   golden-receipt suite.
 */
export function buildGenerationConfig(input: {
  temperature: number;
  maxOutputTokens: number;
  systemInstruction?: string;
  thinkingBudget?: number;
  responseSchema?: Record<string, unknown>;
}): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    temperature: input.temperature,
    maxOutputTokens: input.maxOutputTokens,
    responseMimeType: 'application/json', // Required for JSON output
    systemInstruction: input.systemInstruction, // @google/genai SDK uses string format
  };
  if (input.thinkingBudget !== undefined) {
    generationConfig.thinkingConfig = {
      thinkingBudget: input.thinkingBudget,
    };
  }
  if (input.responseSchema) {
    generationConfig.responseJsonSchema = input.responseSchema;
  }
  return generationConfig;
}

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

/**
 * Convert provider messages into the Gemini `contents` array: each message
 * becomes a text part plus an optional inlineData part for an image or a
 * document (PDF). A PDF rides the same inlineData shape as an image. Pure and
 * exported for unit tests.
 */
export function buildGeminiContents(
  conversationMessages: AIMessage[],
): Array<{ role: 'model' | 'user'; parts: GeminiPart[] }> {
  return conversationMessages.map((msg) => {
    const parts: GeminiPart[] = [{ text: msg.content }];
    if (msg.imageBase64) {
      parts.push({
        inlineData: {
          mimeType: msg.imageMimeType || 'image/png',
          data: msg.imageBase64,
        },
      });
    }
    if (msg.fileBase64) {
      parts.push({
        inlineData: {
          mimeType: msg.fileMimeType || 'application/pdf',
          data: msg.fileBase64,
        },
      });
    }
    return {
      role: msg.role === 'assistant' ? 'model' : ('user' as const),
      parts,
    };
  });
}

export class GeminiProvider extends AIProvider {
  readonly providerId = 'gemini';
  private client: GoogleGenAI | null = null;

  constructor() {
    super();
    this.initializeClient();
  }

  /**
   * Initialize Gemini Developer API client (paid tier, API key auth).
   */
  private initializeClient(): void {
    if (env.GEMINI_API_KEY) {
      this.client = new GoogleGenAI({
        apiKey: env.GEMINI_API_KEY,
      });
    } else {
      console.warn(
        '[GeminiProvider] GEMINI_API_KEY not configured - AI features will not work',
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
   * Get completion from Gemini via the Gemini Developer API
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
        '[GeminiProvider] Gemini API client not configured. Check GEMINI_API_KEY.',
      );
    }

    const model = this.getModelForLevel(level);
    console.log(`[GeminiProvider] Starting completion with model: ${model}`);

    // Separate system message from conversation messages
    const systemMessage = messages.find((m) => m.role === 'system');
    const conversationMessages = messages.filter((m) => m.role !== 'system');

    // Convert messages to Gemini format (text + optional image/document parts)
    const contents = buildGeminiContents(conversationMessages);

    // Build generation config (pure helper, unit-tested)
    const effectiveTemperature =
      config?.temperature ?? this.getDefaultTemperature(level);
    const maxOutputTokens = getModelMaxOutputTokens(model);
    const generationConfig = buildGenerationConfig({
      temperature: effectiveTemperature,
      maxOutputTokens,
      systemInstruction: systemMessage?.content,
      thinkingBudget: config?.thinkingBudget,
      responseSchema: config?.responseSchema,
    });
    if (generationConfig.responseJsonSchema) {
      console.log(
        '[GeminiProvider] Using structured outputs with responseJsonSchema',
      );
    }

    // Wrap the Gemini API call with retry logic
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

    // Extract usage metadata. Thinking-capable models (e.g. Gemini 3.5 Flash)
    // report internal reasoning tokens via `thoughtsTokenCount`, billed at
    // the output rate. See buildTokensFromUsage for details.
    const tokens = buildTokensFromUsage(result.usageMetadata);

    // Log if response seems short relative to limit
    if (tokens.completion > 0 && tokens.completion < maxOutputTokens * 0.5) {
      console.log(
        `[GeminiProvider] Output tokens (${tokens.completion}) well below limit (${maxOutputTokens}), finishReason: ${finishReason || 'unknown'}`,
      );
    }

    if (tokens.thinking > 0) {
      console.log(
        `[GeminiProvider] Thinking tokens: ${tokens.thinking} (billed at output rate; included in total)`,
      );
    }

    return {
      content: result.text || '',
      tokens,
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
