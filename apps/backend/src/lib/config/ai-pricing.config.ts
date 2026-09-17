/**
 * AI Pricing Configuration
 *
 * Centralized pricing for all AI services:
 * - Gemini (text generation) - per token
 * - Imagen (image generation) - per image
 * - Vision SafeSearch (content moderation) - per image
 *
 * Sources:
 * - Gemini: https://ai.google.dev/gemini-api/docs/pricing
 * - Imagen: https://cloud.google.com/vertex-ai/generative-ai/pricing
 * - Vision: https://cloud.google.com/vision/pricing
 */

import { AI_CREDITS_MONTHLY, CENTS_PER_AI_CREDIT } from '@my-eb-app/shared';

export interface ModelPricing {
  promptCentsPerMillion: number;
  completionCentsPerMillion: number;
  contextWindow: number;
  outputTokenLimit: number;
}

// Pricing in cents per 1M tokens (multiply USD price by 100 * 100)
// Output token limits from: https://ai.google.dev/gemini-api/docs/models
export const GEMINI_PRICING: Record<string, ModelPricing> = {
  // Gemini 3.5 Flash (Standard Paid Tier, Global)
  // Flat rate: no >200K input multiplier
  'gemini-3.5-flash': {
    promptCentsPerMillion: 150, // $1.50 per 1M tokens
    completionCentsPerMillion: 900, // $9.00 per 1M tokens
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 65535, // 64k output tokens (API max is exclusive)
  },

  // Gemini 3.6 Flash (Standard Paid Tier, Global). Fleet flash model
  // 2026-08-10 to 2026-08-18; retained for historical ai_usage rows and the
  // accepted benchmark artifact.
  'gemini-3.6-flash': {
    promptCentsPerMillion: 150, // $1.50 per 1M tokens
    completionCentsPerMillion: 750, // $7.50 per 1M tokens
    contextWindow: 1048576,
    outputTokenLimit: 65535,
  },

  // Gemini 3.7 Flash (Standard Paid Tier, Global). Fleet flash model
  // 2026-08-18 to 2026-09-17; retained for historical ai_usage rows.
  // Verified against ai.google.dev/gemini-api/docs/pricing on 2026-08-18:
  // list price identical to gemini-3.6-flash ($1.50 / $7.50, output includes
  // thinking tokens). Google shows a promotional half rate ($0.75 / $3.75)
  // through 2026-12-31; this file books the list rate, as it did for 3.6,
  // so the entries stay comparable.
  'gemini-3.7-flash': {
    promptCentsPerMillion: 150, // $1.50 per 1M tokens
    completionCentsPerMillion: 750, // $7.50 per 1M tokens
    contextWindow: 1048576,
    outputTokenLimit: 65535,
  },

  // Gemini 3.8 Flash (Standard Paid Tier, Global). Fleet flash model since
  // 2026-09-17. Verified against ai.google.dev/gemini-api/docs/pricing on
  // 2026-09-17: list price identical to gemini-3.7-flash ($1.50 / $7.50,
  // output includes thinking tokens). Google shows a promotional half rate
  // ($0.75 / $3.75) through 2026-12-31; this file books the list rate, as
  // it did for 3.6 and 3.7, so the entries stay comparable.
  'gemini-3.8-flash': {
    promptCentsPerMillion: 150, // $1.50 per 1M tokens
    completionCentsPerMillion: 750, // $7.50 per 1M tokens
    contextWindow: 1048576,
    outputTokenLimit: 65535,
  },

  // Gemini 3.5 Flash-Lite (Standard Paid Tier, Global)
  'gemini-3.5-flash-lite': {
    promptCentsPerMillion: 30, // $0.30 per 1M tokens
    completionCentsPerMillion: 250, // $2.50 per 1M tokens
    contextWindow: 1048576,
    outputTokenLimit: 65535,
  },

  // Gemini 3.1 Pro Preview (Standard Paid Tier, prompts <= 200k tokens; the
  // >200k 2x multiplier never applies to our prompt sizes)
  // Verified against ai.google.dev/gemini-api/docs/pricing, 2026-08-05.
  // No production route since 2026-08-18 (fleet on flash; gemini-3.8-flash
  // since 2026-09-17); kept
  // as a benchmark candidate and for historical ai_usage rows.
  'gemini-3.1-pro-preview': {
    promptCentsPerMillion: 200, // $2.00 per 1M tokens (<=200k), $4.00 (>200k)
    completionCentsPerMillion: 1200, // $12.00 per 1M tokens (<=200k), $18.00 (>200k)
    contextWindow: 1048576,
    outputTokenLimit: 65535,
  },

  // Gemini 2.5 Pro (Standard Paid Tier)
  'gemini-2.5-pro': {
    promptCentsPerMillion: 125, // $1.25 per 1M tokens (≤200k), $2.50 (>200k)
    completionCentsPerMillion: 1000, // $10.00 per 1M tokens (≤200k), $15.00 (>200k)
    contextWindow: 2097152, // 2M tokens
    outputTokenLimit: 65535, // 64k output tokens (API max is exclusive)
  },

  // Gemini 2.5 Flash (Standard Paid Tier)
  'gemini-2.5-flash': {
    promptCentsPerMillion: 30, // $0.30 per 1M tokens
    completionCentsPerMillion: 250, // $2.50 per 1M tokens
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 65535, // 64k output tokens (API max is exclusive)
  },

  // Gemini 2.5 Flash Lite (Standard Paid Tier)
  'gemini-2.5-flash-lite': {
    promptCentsPerMillion: 10, // $0.10 per 1M tokens
    completionCentsPerMillion: 40, // $0.40 per 1M tokens
    contextWindow: 1048576, // 1M tokens
    outputTokenLimit: 65535, // 64k output tokens (API max is exclusive)
  },
};

// ============================================================================
// IMAGE GENERATION PRICING (Imagen)
// ============================================================================

/**
 * Imagen pricing in cents per image
 * Source: https://cloud.google.com/vertex-ai/generative-ai/pricing
 */
export const IMAGEN_PRICING: Record<string, number> = {
  'imagen-4.0-fast-generate-001': 2, // $0.02 per image
  'imagen-4.0-generate-001': 4, // $0.04 per image
  'imagen-4.0-ultra-generate-001': 6, // $0.06 per image
};

/**
 * Get cost in cents for image generation
 */
export function getImageGenerationCost(
  model: string,
  imageCount: number,
): number {
  const costPerImage = IMAGEN_PRICING[model];
  if (costPerImage === undefined) {
    console.warn(
      `[AI Pricing] Unknown Imagen model: ${model}, using default pricing`,
    );
    return imageCount * 4; // Default to standard quality pricing
  }
  return imageCount * costPerImage;
}

// ============================================================================
// CONTENT MODERATION PRICING (Vision SafeSearch)
// ============================================================================

/**
 * Vision API pricing in cents per image
 * $1.50 per 1000 images = 0.15 cents per image
 * Source: https://cloud.google.com/vision/pricing
 */
export const VISION_PRICING: Record<string, number> = {
  'vision-safesearch': 0.15, // $0.0015 per image ($1.50 per 1000)
  'vision-text-detection': 0.15, // $0.0015 per image ($1.50 per 1000) - same as SafeSearch
};

/**
 * Get cost in cents for content moderation
 */
export function getContentModerationCost(
  model: string,
  imageCount: number,
): number {
  const costPerImage = VISION_PRICING[model];
  if (costPerImage === undefined) {
    console.warn(
      `[AI Pricing] Unknown Vision model: ${model}, using default pricing`,
    );
    return imageCount * 0.15; // Default to SafeSearch pricing
  }
  return imageCount * costPerImage;
}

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
  completionTokens: number,
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
} {
  const pricing = GEMINI_PRICING[model];

  if (!pricing) {
    console.warn(
      `[Gemini Pricing] Unknown model: ${model}, using default pricing`,
    );
    // Default to 3.5 Flash pricing if model not found (current default text model)
    const defaultPricing = GEMINI_PRICING['gemini-3.5-flash'];
    return calculateTokenCostWithPricing(
      defaultPricing,
      promptTokens,
      completionTokens,
    );
  }

  return calculateTokenCostWithPricing(pricing, promptTokens, completionTokens);
}

function calculateTokenCostWithPricing(
  pricing: ModelPricing,
  promptTokens: number,
  completionTokens: number,
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
} {
  // Convert from per-million to actual token count
  // Keep full precision for accurate cost tracking
  const promptCostCents =
    (promptTokens * pricing.promptCentsPerMillion) / 1_000_000;
  const completionCostCents =
    (completionTokens * pricing.completionCentsPerMillion) / 1_000_000;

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
  cachedTokens: number,
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  cachedCostCents: number;
  cacheSavingsCents: number;
} {
  const pricing = GEMINI_PRICING[model];

  if (!pricing) {
    console.warn(
      `[Gemini Pricing] Unknown model: ${model}, using default pricing`,
    );
    // Default to 3.5 Flash pricing if model not found (current default text model)
    const defaultPricing = GEMINI_PRICING['gemini-3.5-flash'];
    return calculateCachedTokenCostWithPricing(
      defaultPricing,
      promptTokens,
      completionTokens,
      cachedTokens,
    );
  }

  return calculateCachedTokenCostWithPricing(
    pricing,
    promptTokens,
    completionTokens,
    cachedTokens,
  );
}

function calculateCachedTokenCostWithPricing(
  pricing: ModelPricing,
  promptTokens: number,
  completionTokens: number,
  cachedTokens: number,
): {
  promptCostCents: number;
  completionCostCents: number;
  totalCostCents: number;
  cachedCostCents: number;
  cacheSavingsCents: number;
} {
  // Non-cached prompt tokens at full price (keep full precision)
  const promptCostCents =
    (promptTokens * pricing.promptCentsPerMillion) / 1_000_000;

  // Completion tokens at full price (keep full precision)
  const completionCostCents =
    (completionTokens * pricing.completionCentsPerMillion) / 1_000_000;

  // Cached tokens at 25% of input price (75% discount, keep full precision)
  const cachedCostCents =
    (cachedTokens * pricing.promptCentsPerMillion * 0.25) / 1_000_000;

  // Calculate savings (what we would have paid without caching)
  const fullPriceForCachedTokens =
    (cachedTokens * pricing.promptCentsPerMillion) / 1_000_000;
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

/** Fail-closed pricing lookup for explicit model routing and benchmarks. */
export function requireModelPricing(model: string): ModelPricing {
  const pricing = getModelPricing(model);
  if (!pricing) {
    throw new Error(
      `[Gemini Pricing] Unknown explicitly routed model: ${model}`,
    );
  }
  return pricing;
}

/** Cost calculation that never substitutes another model's price. */
export function calculateKnownModelTokenCost(
  model: string,
  promptTokens: number,
  completionTokens: number,
): ReturnType<typeof calculateTokenCost> {
  return calculateTokenCostWithPricing(
    requireModelPricing(model),
    promptTokens,
    completionTokens,
  );
}

/**
 * Get max output tokens for a model
 * Falls back to 65535 (Gemini 2.5 standard) if model not found
 */
export function getModelMaxOutputTokens(model: string): number {
  const pricing = GEMINI_PRICING[model];
  if (!pricing) {
    console.warn(
      `[Gemini Config] Unknown model: ${model}, using default maxOutputTokens: 65535`,
    );
    return 65535;
  }
  return pricing.outputTokenLimit;
}

/**
 * Format a cent cost as a dollar string for INTERNAL LOGS ONLY (correlation
 * traces, cost telemetry). Never send this to a client: user-facing AI
 * allowance surfaces speak credits, not dollars (v2 pricing D7).
 */
export function formatCost(cents: number): string {
  return `$${(cents / 100).toFixed(4)}`;
}

/**
 * Get monthly token limit from environment, by subscription tier.
 *
 * Premium default: 1M tokens per month (AI_MONTHLY_TOKEN_LIMIT)
 * Cost at 60/40 split (60% input, 40% output) with Gemini 3.5 Flash:
 * - Input: 600K tokens @ $1.50/1M = $0.90
 * - Output: 400K tokens @ $9.00/1M = $3.60
 * - Total cost: $4.50 per 1M tokens
 *
 * Free default: 100K tokens per month (AI_MONTHLY_TOKEN_LIMIT_FREE). This is a
 * secondary cost backstop, not a feature grant: the general-AI endpoints (AI
 * budget create, AI budget analyze) are premium-gated, and the unified dollar
 * budget below is the primary cap. A free user only spends tokens on receipt
 * scans (bounded first by their 10 lifetime scans / 20 attempts, v2 pricing
 * D1/D3), so they normally stay far under this allowance.
 */
/**
 * Monthly AI budget in cents. This is the SINGLE hard cap on all metered AI:
 * general AI (budget create/analyze), receipt scanning, and recipe scanning
 * all draw from it, so a user chooses how to spend their allowance. The
 * per-tier token limit below remains as a secondary backstop against
 * pathological single-request token bursts.
 *
 * DERIVED from the shared user-facing allowance (v2 pricing D7: the user
 * sees "500 AI credits/month", 1 credit = 1 cent internally), so the
 * enforced cap can never drift from the advertised number. User-facing
 * surfaces must present this only as credits, never dollars.
 */
export const MONTHLY_AI_BUDGET_CENTS = AI_CREDITS_MONTHLY * CENTS_PER_AI_CREDIT;

const DEFAULT_PREMIUM_TOKEN_LIMIT = 1_000_000;
const DEFAULT_FREE_TOKEN_LIMIT = 100_000;

/**
 * AI usage endpoint label for receipt OCR scans. Receipt scans draw from the
 * same unified monthly budget (MONTHLY_AI_BUDGET_CENTS) as all other metered
 * AI; this label is used to attribute scan cost for analytics and to keep the
 * free tier's separate lifetime scan count on-ramp (the count, not the
 * credits, is what bounds a free user first).
 */
export const RECEIPT_SCAN_AI_ENDPOINT = 'receipt-parse';

/**
 * AI usage endpoint label for the Sync engine's build call (slice S4). The
 * call draws the same unified monthly budget; the label routes the model via
 * TRACKED_AI_ENDPOINT_FEATURES ('receipt-budget-build' -> whatever
 * ai-model-policy.config.ts routes it to; gemini-3.8-flash since 2026-09-17,
 * gemini-3.7-flash from 2026-08-18 until then, gemini-3.1-pro-preview
 * before) and attributes its cost for analytics.
 */
export const RECEIPT_BUDGET_BUILD_AI_ENDPOINT = 'receipt-budget-build';

function parseTokenLimit(envName: string, fallback: number): number {
  const limit = process.env[envName];
  if (!limit) return fallback;
  const parsed = parseInt(limit, 10);
  if (isNaN(parsed) || parsed <= 0) {
    console.warn(
      `[Gemini Pricing] Invalid ${envName}: ${limit}, using default`,
    );
    return fallback;
  }
  return parsed;
}

export function getMonthlyTokenLimit(isPremium: boolean): number {
  return isPremium
    ? parseTokenLimit('AI_MONTHLY_TOKEN_LIMIT', DEFAULT_PREMIUM_TOKEN_LIMIT)
    : parseTokenLimit('AI_MONTHLY_TOKEN_LIMIT_FREE', DEFAULT_FREE_TOKEN_LIMIT);
}
