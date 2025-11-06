import { GoogleGenerativeAI } from '@google/generative-ai';
import { getGeminiModel } from './config/ai.config';

/**
 * As of September 2025, all AI requests are routed exclusively to Gemini Pro 2.5.
 * OpenAI support has been removed.
 */
export type AIProvider = 'gemini';
export type ReasoningLevel = 'minimal' | 'low' | 'medium' | 'high';

interface GeminiErrorDetail {
  '@type': string;
  retryDelay?: string;
}

interface GeminiError extends Error {
  status?: number;
  errorDetails?: GeminiErrorDetail[];
}

export interface AIMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface AIResponse {
  content: string;
  tokens: {
    prompt: number;
    completion: number;
    total: number;
  };
  provider: 'gemini'; // Always Gemini in current implementation
  model: string;
  temperature?: number; // Temperature used for generation
}

/**
 * Configuration for context caching
 * Allows caching of static system prompts to reduce costs
 */
export interface CacheConfig {
  systemPrompt: string; // Static content to cache
  ttlSeconds?: number; // Cache TTL (default: 6 hours = 21600s)
  cacheKey?: string; // Optional key for cache management
}

/**
 * Extended AI response with cache information
 */
export interface AIResponseWithCache extends AIResponse {
  cacheInfo?: {
    cacheHit: boolean; // Whether cache was used
    cachedTokens: number; // Number of tokens served from cache
    cacheName?: string; // Gemini cache resource name
  };
}

export interface StreamChunk {
  content: string;
  done: boolean;
  tokens?: {
    prompt: number;
    completion: number;
    total: number;
  };
}

interface CacheMetadata {
  cacheName: string;
  createdAt: number; // Unix timestamp
  ttl: number; // Seconds
}

class AIProviderService {
  private gemini: GoogleGenerativeAI | null = null;

  // Models that support context caching
  private static CACHE_SUPPORTED_MODELS = new Set([
    'gemini-1.5-pro',
    'gemini-1.5-flash',
    'gemini-1.5-flash-8b',
    'gemini-2.0-flash-exp',
    'gemini-2.5-flash',
  ]);

  // In-memory cache storage: cacheKey -> cache metadata
  // Maps cache keys (e.g., "affiliate-catalog-v2-33") to Gemini cache names
  private cacheStore = new Map<string, CacheMetadata>();

  constructor() {
    // Primary AI Configuration - Always initialize Gemini
    if (process.env.GEMINI_API_KEY) {
      this.gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    } else {
      console.warn('GEMINI_API_KEY not configured - AI features will not work');
    }
  }

  /**
   * Check if a model supports context caching
   * Note: Flash Lite does NOT support caching
   */
  private modelSupportsCache(model: string): boolean {
    return AIProviderService.CACHE_SUPPORTED_MODELS.has(model);
  }

  /**
   * Get cached content name if valid cache exists
   * Returns null if no cache or cache is expired
   */
  private getValidCacheName(cacheKey: string): string | null {
    const cached = this.cacheStore.get(cacheKey);
    if (!cached) return null;

    // Check if cache is still valid (with 5 minute buffer before expiry)
    const now = Date.now();
    const expiresAt = cached.createdAt + (cached.ttl * 1000);
    const bufferMs = 5 * 60 * 1000; // 5 minutes

    if (now < expiresAt - bufferMs) {
      return cached.cacheName;
    }

    // Cache expired - remove from store
    this.cacheStore.delete(cacheKey);
    return null;
  }

  /**
   * Store cache metadata for reuse
   */
  private storeCacheMetadata(cacheKey: string, cacheName: string, ttl: number): void {
    this.cacheStore.set(cacheKey, {
      cacheName,
      createdAt: Date.now(),
      ttl,
    });
  }

  getProviderForReasoningLevel(level: ReasoningLevel): {
    provider: 'gemini';
    model: string;
  } {
    // ALWAYS use Gemini, regardless of any legacy settings
    // Model selection based on reasoning level
    if (!this.gemini) {
      throw new Error(
        'Gemini API key not configured. AI features unavailable.',
      );
    }

    // Use models from configuration
    const model = getGeminiModel(level);
    return { provider: 'gemini', model };
  }

  async *streamCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    temperature?: number,
  ): AsyncGenerator<StreamChunk> {
    const { model } = this.getProviderForReasoningLevel(level);

    // Always use Gemini - provider is hardcoded to 'gemini'
    if (!this.gemini) {
      throw new Error('Gemini is not configured. Please set GEMINI_API_KEY.');
    }

    yield* this.streamGeminiCompletion(messages, model, temperature);
  }

  private async *streamGeminiCompletion(
    messages: AIMessage[],
    model: string,
    temperature?: number,
  ): AsyncGenerator<StreamChunk> {
    if (!this.gemini) throw new Error('Gemini is not configured');

    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        console.log(`[AI Provider] Starting Gemini stream with model: ${model} (attempt ${attempt + 1}/${maxRetries})`);

        // Use temperature based on context or default
        const generationConfig = {
          temperature: temperature ?? this.getDefaultTemperature(model),
          maxOutputTokens: 65536, // Increased for large budget JSON responses
          // Additional settings to prevent markdown
          responseMimeType: 'application/json', // 'text/plain',
        };

        const geminiModel = this.gemini.getGenerativeModel({
          model,
          generationConfig,
        });

        const history = messages.slice(0, -1).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        }));

        const chat = geminiModel.startChat({ history });
        const lastMessage = messages[messages.length - 1];

        const result = await chat.sendMessageStream(lastMessage.content);

        for await (const chunk of result.stream) {
          const text = chunk.text();
          yield {
            content: text,
            done: false,
          };
        }

        const response = await result.response;
        const usage = response.usageMetadata;

        yield {
          content: '',
          done: true,
          tokens: {
            prompt: usage?.promptTokenCount || 0,
            completion: usage?.candidatesTokenCount || 0,
            total:
              (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
          },
        };

        // Success - return from generator
        return;
      } catch (error) {
        lastError = error as Error;
        const geminiError = error as GeminiError;

        // Check if it's a 429 rate limit error
        if (geminiError.status === 429) {
          const retryInfo = geminiError.errorDetails?.find(
            (d) => d['@type'] === 'type.googleapis.com/google.rpc.RetryInfo'
          );
          const retryDelay = retryInfo?.retryDelay;

          const waitMs = retryDelay
            ? parseInt(retryDelay.replace('s', '')) * 1000
            : Math.pow(2, attempt) * 1000; // Exponential backoff: 1s, 2s, 4s

          console.log(`[AI Provider] Rate limited during stream (attempt ${attempt + 1}/${maxRetries}), retrying in ${waitMs}ms`);

          if (attempt < maxRetries - 1) {
            await new Promise(resolve => setTimeout(resolve, waitMs));
            continue;
          }
        }

        // Non-429 error or final attempt - throw
        throw error;
      }
    }

    throw lastError || new Error('Failed after retries');
  }

  async getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    temperature?: number,
  ): Promise<AIResponse> {
    const { model } = this.getProviderForReasoningLevel(level);

    // Always use Gemini - provider is hardcoded to 'gemini'
    if (!this.gemini) {
      throw new Error('Gemini is not configured. Please set GEMINI_API_KEY.');
    }

    return this.getGeminiCompletion(messages, model, temperature);
  }

  /**
   * Get completion with context caching support
   *
   * Caches the system prompt to reduce costs by 75% for cached tokens.
   * Ideal for scenarios where the system prompt is static but user prompts change.
   *
   * @param messages - Must include user messages only (system prompt in cacheConfig)
   * @param cacheConfig - Configuration for caching the system prompt
   * @param level - Reasoning level (use 'low' for Flash model which supports caching)
   * @param temperature - Optional temperature override
   * @returns AIResponseWithCache including cache hit information
   */
  async getCompletionWithCache(
    messages: AIMessage[],
    cacheConfig: CacheConfig,
    level: ReasoningLevel = 'low',
    temperature?: number,
  ): Promise<AIResponseWithCache> {
    const { model } = this.getProviderForReasoningLevel(level);

    if (!this.gemini) {
      throw new Error('Gemini is not configured. Please set GEMINI_API_KEY.');
    }

    return this.getGeminiCompletionWithCache(messages, cacheConfig, model, temperature);
  }

  private async getGeminiCompletion(
    messages: AIMessage[],
    model: string,
    temperature?: number,
  ): Promise<AIResponse> {
    if (!this.gemini) throw new Error('Gemini is not configured');

    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        console.log(`[AI Provider] Starting Gemini completion with model: ${model} (attempt ${attempt + 1}/${maxRetries})`);

        // Use temperature based on context or default
        const effectiveTemperature =
          temperature ?? this.getDefaultTemperature(model);
        const generationConfig = {
          temperature: effectiveTemperature,
          maxOutputTokens: 65536, // Increased for large budget JSON responses
          // Additional settings to prevent markdown
          responseMimeType: 'application/json', // 'text/plain',
        };

        console.log('[AI Provider] Generation config:', generationConfig);

        const geminiModel = this.gemini.getGenerativeModel({
          model,
          generationConfig,
        });

        const history = messages.slice(0, -1).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        }));

        const chat = geminiModel.startChat({ history });
        const lastMessage = messages[messages.length - 1];

        console.log('[AI Provider] Sending message to Gemini, content length:', lastMessage.content.length);
        const startTime = Date.now();

        const result = await chat.sendMessage(lastMessage.content);

        console.log(`[AI Provider] Gemini responded in ${Date.now() - startTime}ms`);

        const response = result.response;
        const usage = response.usageMetadata;

        return {
          content: response.text(),
          tokens: {
            prompt: usage?.promptTokenCount || 0,
            completion: usage?.candidatesTokenCount || 0,
            total:
              (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
          },
          provider: 'gemini',
          model,
          temperature: effectiveTemperature,
        };
      } catch (error) {
        lastError = error as Error;
        const geminiError = error as GeminiError;

        // Check if it's a 429 rate limit error
        if (geminiError.status === 429) {
          const retryInfo = geminiError.errorDetails?.find(
            (d) => d['@type'] === 'type.googleapis.com/google.rpc.RetryInfo'
          );
          const retryDelay = retryInfo?.retryDelay;

          const waitMs = retryDelay
            ? parseInt(retryDelay.replace('s', '')) * 1000
            : Math.pow(2, attempt) * 1000; // Exponential backoff: 1s, 2s, 4s

          console.log(`[AI Provider] Rate limited (attempt ${attempt + 1}/${maxRetries}), retrying in ${waitMs}ms`);

          if (attempt < maxRetries - 1) {
            await new Promise(resolve => setTimeout(resolve, waitMs));
            continue;
          }
        }

        // Non-429 error or final attempt - throw
        throw error;
      }
    }

    throw lastError || new Error('Failed after retries');
  }

  /**
   * Private method for Gemini completion with context caching
   *
   * Uses Gemini's context caching API to cache static system prompts.
   * This reduces costs by 75% for cached tokens.
   */
  private async getGeminiCompletionWithCache(
    messages: AIMessage[],
    cacheConfig: CacheConfig,
    model: string,
    temperature?: number,
  ): Promise<AIResponseWithCache> {
    if (!this.gemini) throw new Error('Gemini is not configured');

    // Check if model supports caching upfront
    if (!this.modelSupportsCache(model)) {
      console.log(`[AI Provider] Model ${model} does not support caching - using non-cached completion`);

      // Merge system prompt with user messages
      const mergedMessages = [
        { role: 'system' as const, content: cacheConfig.systemPrompt },
        ...messages
      ];

      const response = await this.getGeminiCompletion(mergedMessages, model, temperature);

      // Return with empty cache info
      return {
        ...response,
        cacheInfo: {
          cacheHit: false,
          cachedTokens: 0
        }
      };
    }

    const maxRetries = 3;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        console.log(`[AI Provider] Starting Gemini completion WITH CACHE using model: ${model} (attempt ${attempt + 1}/${maxRetries})`);

        const effectiveTemperature = temperature ?? this.getDefaultTemperature(model);
        const ttl = cacheConfig.ttlSeconds || 21600; // Default 6 hours
        const cacheKey = cacheConfig.cacheKey || 'system-prompt-cache';

        // Check if we have a valid cached content already
        let cacheName = this.getValidCacheName(cacheKey);

        if (cacheName) {
          console.log(`[AI Provider] Reusing existing cache: ${cacheName}`);
        } else {
          // No valid cache - create new one
          console.log('[AI Provider] Creating new cached content, TTL:', ttl, 'seconds');

          // Build the cached content request
          const cachedContent = {
            model: `models/${model}`,
            contents: [
              {
                role: 'user',
                parts: [{ text: cacheConfig.systemPrompt }]
              }
            ],
            ttl: `${ttl}s`,
            displayName: cacheKey
          };

          // Create cache using REST API
          // Note: GoogleGenerativeAI SDK doesn't support caching yet, so we use fetch
          const apiKey = process.env.GEMINI_API_KEY;
          if (!apiKey) throw new Error('GEMINI_API_KEY not configured');

          const cacheResponse = await globalThis.fetch(
            `https://generativelanguage.googleapis.com/v1beta/cachedContents`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': apiKey
              },
              body: JSON.stringify(cachedContent)
            }
          );

          if (!cacheResponse.ok) {
            const errorData = await cacheResponse.text();

            // Check if cache is too small (< 1024 tokens required by Gemini)
            // In this case, fallback to non-cached completion
            if (cacheResponse.status === 400 && errorData.includes('too small')) {
              console.log('[AI Provider] Cache too small (<1024 tokens), falling back to non-cached completion');

              // Merge system prompt with user messages and call non-cached version
              const mergedMessages = [
                { role: 'system' as const, content: cacheConfig.systemPrompt },
                ...messages
              ];

              const response = await this.getGeminiCompletion(mergedMessages, model, temperature);

              // Return with empty cache info to indicate no caching was used
              return {
                ...response,
                cacheInfo: {
                  cacheHit: false,
                  cachedTokens: 0
                }
              };
            }

            throw new Error(`Failed to create cache: ${cacheResponse.status} ${errorData}`);
          }

          const cache = await cacheResponse.json() as { name: string };
          cacheName = cache.name;

          // Store cache metadata for future reuse
          this.storeCacheMetadata(cacheKey, cacheName, ttl);
          console.log(`[AI Provider] Cache created and stored: ${cacheName}`);
        }

        // Now use the cached content with the generative model
        // Note: SDK expects full CachedContent type, but API only needs { name: string }
        // Use double cast to bypass type checking since SDK types don't match API reality
        const geminiModel = this.gemini.getGenerativeModel({
          model,
          generationConfig: {
            temperature: effectiveTemperature,
            maxOutputTokens: 65536,
            responseMimeType: 'application/json',
          },
          cachedContent: { name: cacheName } as unknown as Parameters<typeof this.gemini.getGenerativeModel>[0]['cachedContent']
        });

        // Build chat history from remaining messages
        const history = messages.slice(0, -1).map((msg) => ({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        }));

        const chat = geminiModel.startChat({ history });
        const lastMessage = messages[messages.length - 1];

        console.log('[AI Provider] Sending message with cached context, content length:', lastMessage.content.length);
        const startTime = Date.now();

        const result = await chat.sendMessage(lastMessage.content);

        console.log(`[AI Provider] Gemini responded (with cache) in ${Date.now() - startTime}ms`);

        const response = result.response;
        const usage = response.usageMetadata;

        // Calculate cached tokens (system prompt tokens)
        const cachedTokens = usage?.cachedContentTokenCount || 0;

        return {
          content: response.text(),
          tokens: {
            prompt: usage?.promptTokenCount || 0,
            completion: usage?.candidatesTokenCount || 0,
            total: (usage?.promptTokenCount || 0) + (usage?.candidatesTokenCount || 0),
          },
          provider: 'gemini',
          model,
          temperature: effectiveTemperature,
          cacheInfo: {
            cacheHit: cachedTokens > 0,
            cachedTokens,
            cacheName
          }
        };
      } catch (error) {
        lastError = error as Error;
        const geminiError = error as GeminiError;

        // Check if it's a 429 rate limit error
        if (geminiError.status === 429) {
          const retryInfo = geminiError.errorDetails?.find(
            (d) => d['@type'] === 'type.googleapis.com/google.rpc.RetryInfo'
          );
          const retryDelay = retryInfo?.retryDelay;

          const waitMs = retryDelay
            ? parseInt(retryDelay.replace('s', '')) * 1000
            : Math.pow(2, attempt) * 1000;

          console.log(`[AI Provider] Rate limited with cache (attempt ${attempt + 1}/${maxRetries}), retrying in ${waitMs}ms`);

          if (attempt < maxRetries - 1) {
            await new Promise(resolve => setTimeout(resolve, waitMs));
            continue;
          }
        }

        // Non-429 error or final attempt - throw
        throw error;
      }
    }

    throw lastError || new Error('Failed after retries');
  }

  async generateResponse(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    options?: { format?: string; temperature?: number }
  ): Promise<{
    content: string;
    usage: { prompt: number; completion: number; total: number };
    model: string;
    reasoningTokens?: number;
  }> {
    const { model } = this.getProviderForReasoningLevel(level);
    const response = await this.getGeminiCompletion(
      messages,
      model,
      options?.temperature
    );

    return {
      content: response.content,
      usage: response.tokens,
      model: response.model,
      reasoningTokens: 0 // Gemini doesn't have separate reasoning tokens
    };
  }

  async *generateStreamResponse(
    messages: AIMessage[],
    level: ReasoningLevel = 'medium',
    options?: { format?: string; temperature?: number }
  ): AsyncGenerator<{
    type: 'content' | 'usage';
    content?: string;
    usage?: { prompt: number; completion: number; total: number };
    model?: string;
    reasoningTokens?: number;
  }> {
    const { model } = this.getProviderForReasoningLevel(level);

    let totalTokens = { prompt: 0, completion: 0, total: 0 };

    for await (const chunk of this.streamGeminiCompletion(messages, model, options?.temperature)) {
      if (chunk.content) {
        yield { type: 'content', content: chunk.content };
      }

      if (chunk.tokens) {
        totalTokens = chunk.tokens;
      }

      if (chunk.done) {
        yield {
          type: 'usage',
          usage: totalTokens,
          model,
          reasoningTokens: 0
        };
      }
    }
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  /**
   * Get default temperature based on model and use case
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
  private getDefaultTemperature(_model: string): number {
    // Default moderate temperature for general tasks
    return 0.7;
  }
}

export const aiProvider = new AIProviderService();
