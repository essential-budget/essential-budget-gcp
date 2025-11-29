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

// Provider factory
export {
  getProvider,
  getProviderForLevel,
  getDefaultProvider,
  clearProviderInstances,
  type ProviderType,
} from './provider.factory';

// Backward compatibility: Export default provider instance
// This allows existing code to work with: import { aiProvider } from '../lib/ai-providers'
import { getDefaultProvider } from './provider.factory';
export const aiProvider = getDefaultProvider();
