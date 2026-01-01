/**
 * AI Providers Module
 *
 * Exports all provider-related types, classes, and factory functions.
 * Uses proper provider pattern for extensibility.
 */

// Base provider abstraction
export { AIProvider } from './base.provider';
export type {
  AIMessage,
  AIResponse,
  CompletionConfig,
  ReasoningLevel,
} from './base.provider';

// Concrete providers
export { GeminiProvider } from './gemini.provider';
export { MockAIProvider } from './mock.provider';

// Image generation provider
export {
  ImageGenerationProvider,
  getImageGenerationProvider,
  clearImageGenerationProvider,
  type ImageGenerationConfig,
  type ImageGenerationResult,
  type ImagenQuality,
} from './image-generation.provider';

// Content moderation provider
export {
  ContentModerationProvider,
  getContentModerationProvider,
  clearContentModerationProvider,
  type ModerationResult,
  type TextModerationResult,
} from './content-moderation.provider';

// Provider factory
export {
  getProvider,
  getProviderForLevel,
  getDefaultProvider,
  clearProviderInstances,
  type ProviderType,
} from './provider.factory';

// Retry utility for transient error handling
export {
  withRetry,
  classifyError,
  type ErrorCategory,
  type RetryOptions,
  type RetryResult,
} from './retry';

// Backward compatibility: Export default provider instance
// This allows existing code to work with: import { aiProvider } from '../lib/ai-providers'
import { getDefaultProvider } from './provider.factory';
export const aiProvider = getDefaultProvider();
