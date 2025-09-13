/**
 * Backend AI Configuration - Gemini Exclusive Strategy
 *
 * As of September 2025, all AI features use Gemini Pro 2.5 exclusively.
 * This is the source of truth for backend AI configuration.
 *
 * Decision Date: September 2025
 */

export const AI_BACKEND_CONFIG = {
  // Provider configuration - ALWAYS Gemini
  defaultProvider: 'gemini' as const,
  enabledByDefault: true, // AI features are enabled by default for users

  // Model mapping for reasoning levels
  models: {
    gemini: {
      minimal: process.env.GEMINI_MODEL_MINIMAL || 'gemini-2.0-flash-exp',
      low: process.env.GEMINI_MODEL_LOW || 'gemini-2.0-flash-exp',
      medium: process.env.GEMINI_MODEL_MEDIUM || 'gemini-2.0-pro-exp',
      high: process.env.GEMINI_MODEL_HIGH || 'gemini-2.0-pro-exp',
    },
  },

  // API Keys (Gemini is required)
  apiKeys: {
    gemini: process.env.GEMINI_API_KEY,
  },

  // Rate limiting per user
  rateLimits: {
    free: {
      requestsPerDay: 10,
      requestsPerHour: 5,
      tokensPerDay: 100000,
    },
    premium: {
      requestsPerDay: 100,
      requestsPerHour: 20,
      tokensPerDay: 1000000,
    },
  },

  // Token limits per request
  tokenLimits: {
    maxInputTokens: 100000,
    maxOutputTokens: 8192,
    maxTotalTokens: 108192,
  },

  // Caching configuration (Gemini-specific)
  caching: {
    enabled: true,
    ttl: 300, // 5 minutes
    maxCacheSize: 100, // MB
    discountRate: 0.75, // 75% discount on cached content
  },

  // JSON generation settings
  jsonGeneration: {
    enabled: true,
    strictMode: true,
    retryOnFailure: true,
    maxRetries: 3,
  },

  // Monitoring and metrics
  monitoring: {
    enabled: true,
    logLevel: process.env.AI_LOG_LEVEL || 'info',
    metricsNamespace: 'ai.gemini',
    trackCost: true,
    trackLatency: true,
    trackErrors: true,
  },

  // Feature flags
  features: {
    streaming: true,
    functionCalling: true,
    visionSupport: true,
    codeGeneration: true,
  },

  // Error messages
  errors: {
    noApiKey:
      'Gemini API key not configured. Please set GEMINI_API_KEY environment variable.',
    rateLimitExceeded: 'AI rate limit exceeded. Please try again later.',
    invalidModel: 'Invalid model specified. Using default model.',
  },
};

// Validate configuration on startup
export function validateAIConfig(): void {
  if (!AI_BACKEND_CONFIG.apiKeys.gemini) {
    console.error(AI_BACKEND_CONFIG.errors.noApiKey);
    // Don't throw - allow app to start but AI features won't work
  }
}

// Helper to get model for reasoning level
export function getGeminiModel(
  level: 'minimal' | 'low' | 'medium' | 'high',
): string {
  return AI_BACKEND_CONFIG.models.gemini[level];
}

// Helper to check if user can use AI
export function canUseAI(
  userTier: 'free' | 'premium',
  currentUsage: number,
  userDisabledAI = false,
): boolean {
  // If user explicitly disabled AI, return false
  if (userDisabledAI) return false;

  const limits = AI_BACKEND_CONFIG.rateLimits[userTier];
  return currentUsage < limits.requestsPerDay;
}

export default AI_BACKEND_CONFIG;
