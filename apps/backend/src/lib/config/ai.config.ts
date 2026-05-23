/**
 * Backend AI Configuration - Gemini Exclusive Strategy
 *
 * Text generation runs on Gemini 3.5 Flash via the Gemini Developer API
 * (paid tier, API key auth). Image generation (Imagen 4) continues to run
 * on Vertex AI in us-central1 because Imagen is Vertex-only.
 *
 * Per Google's Gemini API paid-tier terms, prompts and responses are NOT
 * used to train models; they may be transiently cached in any country
 * where Google maintains facilities.
 */

export const AI_BACKEND_CONFIG = {
  // Provider configuration - ALWAYS Gemini
  defaultProvider: 'gemini' as const,
  enabledByDefault: true, // AI features are enabled by default for users

  // Model mapping for reasoning levels
  models: {
    gemini: {
      minimal: process.env.GEMINI_MODEL_MINIMAL!,
      low: process.env.GEMINI_MODEL_LOW!,
      medium: process.env.GEMINI_MODEL_MEDIUM!,
      high: process.env.GEMINI_MODEL_HIGH!,
    },
  },

  // GCP Configuration (Vertex AI) - used only by image generation (Imagen).
  // Text generation uses the Gemini Developer API via GEMINI_API_KEY.
  gcp: {
    projectId: process.env.GCP_PROJECT_ID || process.env.FIREBASE_PROJECT_ID,
    location: process.env.GCP_LOCATION || 'us-central1',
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

  // Token limits per request (reference values - actual limits come from ai-pricing.config.ts)
  tokenLimits: {
    maxInputTokens: 1048576, // 1M tokens (Gemini 3.5 Flash, 2.5 Flash/Lite); Pro families support 2M
    maxOutputTokens: 65535, // 64k tokens (API max is exclusive)
    maxTotalTokens: 1114112, // ~1M input + 64k output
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
    logLevel: process.env.AI_LOG_LEVEL!,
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
    noGcpProject:
      'GCP Project ID not configured. Please set GCP_PROJECT_ID environment variable.',
    rateLimitExceeded: 'AI rate limit exceeded. Please try again later.',
    invalidModel: 'Invalid model specified. Using default model.',
  },
};

// Validate configuration on startup
export function validateAIConfig(): void {
  if (!AI_BACKEND_CONFIG.gcp.projectId) {
    console.error(AI_BACKEND_CONFIG.errors.noGcpProject);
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
