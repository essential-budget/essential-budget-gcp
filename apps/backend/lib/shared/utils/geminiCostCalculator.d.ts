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
/**
 * Calculate the cost of a Gemini API call based on token usage and model
 * @param tokens - Token usage from the API response
 * @param model - Model name (e.g., "gemini-2.5-pro", "gemini-2.5-flash")
 * @returns Cost breakdown with formatted strings
 */
export declare function calculateGeminiCost(tokens: TokenUsage, model: string): CostBreakdown;
/**
 * Calculate raw cost as a number (for backend usage)
 * @param tokens - Token usage from the API response
 * @param model - Model name
 * @returns Total cost as a number
 */
export declare function calculateGeminiCostRaw(tokens: TokenUsage, model: string): number;
/**
 * Format token count with thousands separator
 * @param tokens - Number of tokens
 * @returns Formatted string
 */
export declare function formatTokenCount(tokens: number): string;
/**
 * Get pricing information for a model
 * @param model - Model name
 * @param promptTokens - Optional prompt token count to determine pricing tier
 * @returns Pricing per million tokens
 */
export declare function getModelPricing(model: string, promptTokens?: number): {
    input: number;
    output: number;
};
//# sourceMappingURL=geminiCostCalculator.d.ts.map