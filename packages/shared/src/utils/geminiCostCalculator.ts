/**
 * Gemini API Cost Calculator
 * Pricing as of September 2025
 * https://ai.google.dev/gemini-api/docs/pricing
 */

export interface TokenUsage {
  prompt: number;
  completion: number;
  total?: number;
}

export interface CostBreakdown {
  input: string;
  output: string;
  total: string;
}

// Pricing per 1 million tokens (as of January 2025)
const GEMINI_PRICING = {
  flash: {
    input: 0.075, // $0.075 per 1M input tokens
    output: 0.3, // $0.30 per 1M output tokens
  },
  pro: {
    // Pricing varies based on prompt size
    standard: {
      // ≤200k tokens
      input: 1.25, // $1.25 per 1M input tokens
      output: 10.0, // $10.00 per 1M output tokens (includes thinking tokens)
    },
    large: {
      // >200k tokens
      input: 2.5, // $2.50 per 1M input tokens
      output: 15.0, // $15.00 per 1M output tokens (includes thinking tokens)
    },
  },
};

/**
 * Calculate the cost of a Gemini API call based on token usage and model
 * @param tokens - Token usage from the API response
 * @param model - Model name (e.g., "gemini-2.5-pro", "gemini-2.5-flash")
 * @returns Cost breakdown with formatted strings
 */
export function calculateGeminiCost(
  tokens: TokenUsage,
  model: string,
): CostBreakdown {
  let inputPricePerMillion: number;
  let outputPricePerMillion: number;

  if (model.toLowerCase().includes('flash')) {
    inputPricePerMillion = GEMINI_PRICING.flash.input;
    outputPricePerMillion = GEMINI_PRICING.flash.output;
  } else if (model.toLowerCase().includes('pro')) {
    // Use different pricing based on prompt size
    const isLargePrompt = tokens.prompt > 200000;
    const pricing = isLargePrompt
      ? GEMINI_PRICING.pro.large
      : GEMINI_PRICING.pro.standard;
    inputPricePerMillion = pricing.input;
    outputPricePerMillion = pricing.output;
  } else {
    // Default to Pro standard pricing if model unknown
    inputPricePerMillion = GEMINI_PRICING.pro.standard.input;
    outputPricePerMillion = GEMINI_PRICING.pro.standard.output;
  }

  const inputCost = (tokens.prompt / 1000000) * inputPricePerMillion;
  const outputCost = (tokens.completion / 1000000) * outputPricePerMillion;
  const totalCost = inputCost + outputCost;

  return {
    input: inputCost.toFixed(6),
    output: outputCost.toFixed(6),
    total: totalCost.toFixed(6),
  };
}

/**
 * Calculate raw cost as a number (for backend usage)
 * @param tokens - Token usage from the API response
 * @param model - Model name
 * @returns Total cost as a number
 */
export function calculateGeminiCostRaw(
  tokens: TokenUsage,
  model: string,
): number {
  const costBreakdown = calculateGeminiCost(tokens, model);
  return parseFloat(costBreakdown.total);
}

/**
 * Format token count with thousands separator
 * @param tokens - Number of tokens
 * @returns Formatted string
 */
export function formatTokenCount(tokens: number): string {
  return tokens.toLocaleString();
}

/**
 * Get pricing information for a model
 * @param model - Model name
 * @param promptTokens - Optional prompt token count to determine pricing tier
 * @returns Pricing per million tokens
 */
export function getModelPricing(
  model: string,
  promptTokens?: number,
): { input: number; output: number } {
  if (model.toLowerCase().includes('flash')) {
    return GEMINI_PRICING.flash;
  }
  // For Pro model, return pricing based on prompt size
  const isLargePrompt = promptTokens && promptTokens > 200000;
  return isLargePrompt ? GEMINI_PRICING.pro.large : GEMINI_PRICING.pro.standard;
}