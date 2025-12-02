/**
 * AI Provider Factory
 *
 * Factory pattern for creating and managing AI providers.
 * Supports provider selection based on configuration or reasoning level.
 */

import { AIProvider, type ReasoningLevel } from './base.provider';
import { GeminiProvider } from './gemini.provider';
import { MockAIProvider } from './mock.provider';

/**
 * Available provider types
 */
export type ProviderType = 'gemini' | 'mock';

/**
 * Provider registry - maps provider types to their implementations
 */
const PROVIDER_REGISTRY: Record<ProviderType, () => AIProvider> = {
  gemini: () => new GeminiProvider(),
  mock: () => new MockAIProvider(),
  // Future providers can be added here:
  // 'gemini-thinking': () => new GeminiThinkingProvider(),
  // 'vertex-claude': () => new VertexClaudeProvider(),
  // etc.
};

/**
 * Provider selection strategy based on reasoning level
 *
 * This allows routing different reasoning levels to different providers.
 * Currently all levels use Gemini, but this can be easily changed.
 */
const PROVIDER_FOR_LEVEL: Record<ReasoningLevel, ProviderType> = {
  minimal: 'gemini',
  low: 'gemini',
  medium: 'gemini',
  high: 'gemini',
  // Future: Route 'high' to more advanced models
  // high: 'gemini-thinking',
};

/**
 * Singleton instances of providers
 * Avoids recreating clients for each request
 */
const providerInstances = new Map<ProviderType, AIProvider>();

/**
 * Get AI provider instance for a specific provider type
 */
export function getProvider(type: ProviderType): AIProvider {
  // Return existing instance if available
  if (providerInstances.has(type)) {
    return providerInstances.get(type)!;
  }

  // Create new instance
  const factory = PROVIDER_REGISTRY[type];
  if (!factory) {
    throw new Error(`[ProviderFactory] Unknown provider type: ${type}`);
  }

  const instance = factory();
  providerInstances.set(type, instance);
  return instance;
}

/**
 * Get AI provider for a reasoning level
 *
 * Uses the provider selection strategy to determine which provider to use.
 */
export function getProviderForLevel(level: ReasoningLevel): AIProvider {
  const providerType = PROVIDER_FOR_LEVEL[level];
  return getProvider(providerType);
}

/**
 * Detect if running in a test environment
 */
function isTestEnvironment(): boolean {
  return (
    process.env.NODE_ENV === 'test' ||
    process.env.CI === 'true' ||
    process.env.TEST_AI_MOCK === 'true'
  );
}

/**
 * Get default provider
 *
 * Returns mock provider in test/CI environments, otherwise Gemini.
 */
export function getDefaultProvider(): AIProvider {
  if (isTestEnvironment()) {
    return getProvider('mock');
  }
  return getProvider('gemini');
}

/**
 * Clear provider instances (useful for testing)
 */
export function clearProviderInstances(): void {
  providerInstances.clear();
}
