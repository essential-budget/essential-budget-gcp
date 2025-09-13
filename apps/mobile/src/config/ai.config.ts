/**
 * AI Configuration - Gemini Exclusive Strategy
 *
 * As of September 2025, all AI features use Gemini Pro 2.5 exclusively.
 * This configuration centralizes all AI-related settings.
 *
 * Decision Date: September 2025

 *
 * Rationale for Gemini-only approach:
 * - Cost Efficiency: 10x lower cost than comparable models
 * - Performance: Reliable JSON generation with proper schema validation
 * - Context Window: 2M tokens capacity handles large transaction datasets
 * - Caching: 75% discount on cached content reduces operational costs
 * - Availability: Stable API with good uptime and regional availability
 */

export const AI_CONFIG = {
  // Primary AI Configuration
  provider: 'gemini' as const,
  enabled: true, // Always available
  enabledByDefault: true, // AI features are enabled by default for premium users
  premiumOnly: true,

  // Gemini-specific settings
  gemini: {
    models: {
      minimal: 'gemini-2.0-flash-exp',
      low: 'gemini-2.0-flash-exp',
      medium: 'gemini-2.0-pro-exp',
      high: 'gemini-2.0-pro-exp',
    },
    features: {
      caching: true,
      contextWindow: 2000000, // 2M tokens
      jsonMode: true,
      streamingEnabled: true,
    },
    pricing: {
      // Per 1M tokens (as of September 2025)
      input: 1.25,
      output: 10,
      cachedInput: 0.3125, // 75% discount
    },
  },

  // Feature flags for AI functionality
  features: {
    budgetCreation: true,
    transactionAnalysis: true,
    receiptScanning: true,
    groceryListGeneration: true,
    aiAssistant: true,
  },

  // Rate limiting (per user)
  rateLimits: {
    requestsPerDay: 100,
    requestsPerHour: 20,
    tokensPerDay: 1000000,
  },

  // Deprecated providers (maintained for future reactivation)
  _deprecated: {
    openai: {
      enabled: false,
      reason:
        'Cost (7-10x more expensive) and reliability issues with JSON generation',
      reactivationCriteria: [
        'Cost parity with Gemini (<$2 per 1M tokens)',
        'Native JSON mode with schema validation',
        'Context caching support',
        'Improved structured output generation',
      ],
    },
    claude: {
      enabled: false,
      reason: 'Not implemented yet, but reserved for future use',
    },
  },

  // Monitoring configuration
  monitoring: {
    trackUsage: true,
    trackErrors: true,
    trackLatency: true,
    trackCost: true,
    metricsPrefix: 'ai.gemini',
  },
};

// Type definitions for AI settings
export interface UserAIPreferences {
  aiEnabled?: boolean; // Optional, defaults to true
  reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  // Provider is always 'gemini', not user-configurable
  provider?: 'gemini';
}

// Helper function to get model for reasoning level
export function getModelForReasoningLevel(
  level: UserAIPreferences['reasoningLevel'],
): string {
  return AI_CONFIG.gemini.models[level];
}

// Helper function to check if AI is available for user
export function isAIAvailable(user: {
  subscription?: { status?: string };
  aiPreferences?: { aiEnabled?: boolean };
}): boolean {
  const isPremium = user.subscription?.status === 'premium';
  // Check if user has explicitly disabled AI, otherwise default to enabled
  const userEnabled = user.aiPreferences?.aiEnabled !== false;
  return AI_CONFIG.enabled && userEnabled && (!AI_CONFIG.premiumOnly || isPremium);
}

// Cost calculation helper
export function estimateAICost(
  inputTokens: number,
  outputTokens: number,
  cached = false,
): number {
  const inputCost = cached
    ? AI_CONFIG.gemini.pricing.cachedInput
    : AI_CONFIG.gemini.pricing.input;

  const inputTotal = (inputTokens / 1000000) * inputCost;
  const outputTotal =
    (outputTokens / 1000000) * AI_CONFIG.gemini.pricing.output;

  return inputTotal + outputTotal;
}

export default AI_CONFIG;
