/**
 * Gemini Pricing Configuration
 *
 * Pricing as of January 2025 (in USD per 1M tokens)
 * Source: https://ai.google.dev/gemini-api/docs/pricing
 *
 * All prices are stored as cents per 1M tokens to avoid floating point issues
 */

export interface ModelPricing {
  promptCentsPerMillion: number;
  completionCentsPerMillion: number;
  contextWindow: number;
  outputTokenLimit: number;
}

// Pricing in cents per 1M tokens (multiply USD price by 100 * 100)
export const GEMINI_PRICING: Record<string, ModelPricing> = {
  // Gemini 2.5 Pro (Standard Paid Tier)
  'gemini-2.5-pro': {
    promptCentsPerMillion: 125, // $1.25 per 1M tokens (≤200k), $2.50 (>200k)
    completionCentsPerMillion: 1000, // $10.00 per 1M tokens (≤200k), $15.00 (>200k)
    contextWindow: 2097152, // 2M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 2.5 Flash (Standard Paid Tier)
  'gemini-2.5-flash': {
    promptCentsPerMillion: 30, // $0.30 per 1M tokens
    completionCentsPerMillion: 250, // $2.50 per 1M tokens
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 2.5 Flash Lite (Standard Paid Tier)
  'gemini-2.5-flash-lite': {
    promptCentsPerMillion: 10, // $0.10 per 1M tokens
    completionCentsPerMillion: 40, // $0.40 per 1M tokens
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 2.0 Flash (Experimental - Free while in preview)
  'gemini-2.0-flash-exp': {
    promptCentsPerMillion: 0, // Free during experimental phase
    completionCentsPerMillion: 0, // Free during experimental phase
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 1.5 Flash (Legacy)
  'gemini-1.5-flash': {
    promptCentsPerMillion: 7.5, // $0.075 per 1M tokens (≤128k), $0.15 (>128k)
    completionCentsPerMillion: 30, // $0.30 per 1M tokens (≤128k), $0.60 (>128k)
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 1.5 Flash 8B (Legacy)
  'gemini-1.5-flash-8b': {
    promptCentsPerMillion: 3.75, // $0.0375 per 1M tokens (≤128k), $0.075 (>128k)
    completionCentsPerMillion: 15, // $0.15 per 1M tokens (≤128k), $0.30 (>128k)
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 1.5 Pro (Legacy)
  'gemini-1.5-pro': {
    promptCentsPerMillion: 125, // $1.25 per 1M tokens (≤128k), $2.50 (>128k)
    completionCentsPerMillion: 500, // $5.00 per 1M tokens (≤128k), $10.00 (>128k)
    contextWindow: 2097152, // 2M tokens
    outputTokenLimit: 8192,
  },

  // Gemini 1.0 Pro (Deprecated)
  'gemini-1.0-pro': {
    promptCentsPerMillion: 50, // $0.50 per 1M tokens
    completionCentsPerMillion: 150, // $1.50 per 1M tokens
    contextWindow: 32768, // 32K tokens
    outputTokenLimit: 8192,
  },
};

/**
 * Calculate cost in cents for token usage
 *
 * @param model - The Gemini model name
 * @param promptTokens - Number of prompt/input tokens
 * @param completionTokens - Number of completion/output tokens
 * @returns Object with costs in cents (integer to avoid floating point)
 */
export function calculateTokenCost(
  model: string,
  promptTokens: number,
  completionTokens: number
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
} {
  const pricing = GEMINI_PRICING[model];

  if (!pricing) {
    console.warn(`[Gemini Pricing] Unknown model: ${model}, using default pricing`);
    // Default to Flash pricing if model not found
    const defaultPricing = GEMINI_PRICING['gemini-1.5-flash'];
    return calculateTokenCostWithPricing(defaultPricing, promptTokens, completionTokens);
  }

  return calculateTokenCostWithPricing(pricing, promptTokens, completionTokens);
}

function calculateTokenCostWithPricing(
  pricing: ModelPricing,
  promptTokens: number,
  completionTokens: number
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
} {
  // Convert from per-million to actual token count
  // Keep full precision for accurate cost tracking
  const promptCostCents = (promptTokens * pricing.promptCentsPerMillion) / 1_000_000;
  const completionCostCents = (completionTokens * pricing.completionCentsPerMillion) / 1_000_000;

  return {
    promptCostCents,
    completionCostCents,
    totalCostCents: promptCostCents + completionCostCents,
  };
}

/**
 * Calculate cost with context caching discount
 *
 * Cached tokens cost 25% of regular input tokens (75% discount).
 * Non-cached tokens are charged at full price.
 *
 * @param model - The Gemini model name
 * @param promptTokens - Number of prompt/input tokens (non-cached)
 * @param completionTokens - Number of completion/output tokens
 * @param cachedTokens - Number of cached input tokens (75% discount)
 * @returns Object with costs in cents including cache savings
 */
export function calculateCachedTokenCost(
  model: string,
  promptTokens: number,
  completionTokens: number,
  cachedTokens: number
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  cachedCostCents: number;
  cacheSavingsCents: number;
} {
  const pricing = GEMINI_PRICING[model];

  if (!pricing) {
    console.warn(`[Gemini Pricing] Unknown model: ${model}, using default pricing`);
    // Default to Flash pricing if model not found
    const defaultPricing = GEMINI_PRICING['gemini-1.5-flash'];
    return calculateCachedTokenCostWithPricing(
      defaultPricing,
      promptTokens,
      completionTokens,
      cachedTokens
    );
  }

  return calculateCachedTokenCostWithPricing(
    pricing,
    promptTokens,
    completionTokens,
    cachedTokens
  );
}

function calculateCachedTokenCostWithPricing(
  pricing: ModelPricing,
  promptTokens: number,
  completionTokens: number,
  cachedTokens: number
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  cachedCostCents: number;
  cacheSavingsCents: number;
} {
  // Non-cached prompt tokens at full price (keep full precision)
  const promptCostCents = (promptTokens * pricing.promptCentsPerMillion) / 1_000_000;

  // Completion tokens at full price (keep full precision)
  const completionCostCents = (completionTokens * pricing.completionCentsPerMillion) / 1_000_000;

  // Cached tokens at 25% of input price (75% discount, keep full precision)
  const cachedCostCents = (cachedTokens * pricing.promptCentsPerMillion * 0.25) / 1_000_000;

  // Calculate savings (what we would have paid without caching)
  const fullPriceForCachedTokens = (cachedTokens * pricing.promptCentsPerMillion) / 1_000_000;
  const cacheSavingsCents = fullPriceForCachedTokens - cachedCostCents;

  return {
    promptCostCents,
    completionCostCents,
    cachedCostCents,
    cacheSavingsCents,
    totalCostCents: promptCostCents + completionCostCents + cachedCostCents,
  };
}

/**
 * Get model pricing info
 */
export function getModelPricing(model: string): ModelPricing | undefined {
  return GEMINI_PRICING[model];
}

/**
 * Format cost for display
 */
export function formatCost(cents: number): string {
  return `$${(cents / 100).toFixed(4)}`;
}

/**
 * Get monthly token limit from environment
 *
 * Default: 1M tokens per month
 * Cost at 60/40 split (60% input, 40% output):
 * - Input: 600K tokens @ $1.25/1M = $0.75
 * - Output: 400K tokens @ $10.00/1M = $4.00
 * - Total cost: $4.75 per 1M tokens
 */
export function getMonthlyTokenLimit(): number {
  const limit = process.env.AI_MONTHLY_TOKEN_LIMIT;
  if (!limit) {
    // Default to 1M tokens per month
    return 1_000_000;
  }
  const parsed = parseInt(limit, 10);
  if (isNaN(parsed) || parsed <= 0) {
    console.warn(`[Gemini Pricing] Invalid AI_MONTHLY_TOKEN_LIMIT: ${limit}, using default`);
    return 1_000_000;
  }
  return parsed;
}