/**
 * Abstract AI Provider Base Class
 *
 * Defines the contract that all AI providers must implement.
 * Supports single prompt-response interactions with optional structured outputs.
 */

export type ReasoningLevel = 'minimal' | 'low' | 'medium' | 'high';

export interface AIMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  /** Optional base64-encoded image (PNG/JPEG) for vision models */
  imageBase64?: string;
  /** MIME type for the image (default: 'image/png') */
  imageMimeType?: 'image/png' | 'image/jpeg';
  /**
   * Optional base64-encoded document (PDF) for multimodal models. Gemini
   * extracts a PDF's natively embedded text losslessly, so for a text-based
   * document (e.g. an emailed receipt) this is more accurate and cheaper than
   * rasterizing to an image. Carried as an inlineData part, exactly like an
   * image. A message may carry text plus an image OR a document.
   */
  fileBase64?: string;
  /** MIME type for the document part (default: 'application/pdf'). */
  fileMimeType?: 'application/pdf';
}

export interface AIResponse {
  content: string;
  tokens: {
    prompt: number;
    completion: number;
    /**
     * Internal reasoning tokens consumed by thinking-capable models on the way
     * to producing the visible answer. Billed at the output rate. 0 when the
     * model doesn't think or didn't produce thoughts for this request.
     */
    thinking: number;
    /** prompt + completion + thinking */
    total: number;
  };
  provider: string; // Provider identifier (e.g., 'gemini', 'gemini-thinking')
  model: string; // Model name (e.g., 'gemini-3.5-flash')
  temperature?: number;
  finishReason?: string; // Why generation stopped (STOP, MAX_TOKENS, SAFETY, etc.)
  /** Effective provider request settings, safe to persist without prompt data. */
  requestMetadata?: AIRequestMetadata;
}

export interface AIRequestMetadata {
  model: string;
  semanticReasoningLevel: ReasoningLevel;
  effectiveThinkingSetting: string;
  samplingParametersPresent: boolean;
}

export interface CompletionConfig {
  /** Exact stable model override for benchmarked or reviewed feature routing. */
  model?: string;
  temperature?: number;
  /** Per-request output ceiling, bounded by the selected model's own limit. */
  maxOutputTokens?: number;
  responseSchema?: Record<string, unknown>; // JSON Schema for structured outputs
  /**
   * Cap on internal reasoning tokens (billed at the output rate). Use for
   * deterministic extraction tasks where unbounded thinking is pure cost:
   * the golden-receipt suite observed a stochastic 62,912-token spike
   * (~57 cents for one scan at the $9/MTok flash rate then routed; ~16
   * cents at flash-lite rates) on a task that normally thinks <3,500.
   */
  thinkingBudget?: number;
  /**
   * Client-side HTTP deadline for this provider request. A timeout is
   * ambiguous: the provider may continue processing and charge for the call,
   * so callers must not automatically submit the same paid work again.
   */
  requestTimeoutMs?: number;
  /**
   * Disable the provider's default transient-error retry for cost-sensitive
   * work where one logical operation must produce at most one paid request.
   */
  retryTransientErrors?: boolean;
  /** Client cancellation; provider billing may still occur after abort. */
  abortSignal?: AbortSignal;
}

/**
 * Abstract base class for AI providers
 *
 * Each concrete provider (Gemini, future Google AI services, etc.) extends this class
 * and implements the required methods.
 */
export abstract class AIProvider {
  /**
   * Provider identifier (e.g., 'gemini', 'gemini-thinking')
   */
  abstract readonly providerId: string;

  /**
   * Get completion from AI provider
   *
   * @param messages - Array of messages (system, user, assistant)
   * @param level - Reasoning level (determines model selection)
   * @param config - Optional configuration (temperature, structured outputs)
   * @returns AI response with content and token usage
   */
  abstract getCompletion(
    messages: AIMessage[],
    level: ReasoningLevel,
    config?: CompletionConfig,
  ): Promise<AIResponse>;

  /**
   * Get the model name for a given reasoning level
   *
   * @param level - Reasoning level
   * @returns Model identifier
   */
  abstract getModelForLevel(level: ReasoningLevel): string;

  /**
   * Estimate token count from text (rough approximation)
   * Default implementation: 1 token ≈ 4 characters
   *
   * Providers can override this for more accurate estimates.
   */
  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  /**
   * Get default temperature for a reasoning level
   * Can be overridden by providers for level-specific defaults
   */
  protected getDefaultTemperature(_level: ReasoningLevel): number {
    return 0.7; // Moderate creativity - good for general tasks
  }
}
