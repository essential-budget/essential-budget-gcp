import { z } from 'zod';

/**
 * AI Transaction Matching Schema
 *
 * Schema for Vertex AI structured outputs when matching bank transactions to budget items.
 * Premium users get structured outputs, free users get copy/paste prompts.
 *
 * This generates proper JSON Schema for Vertex AI to enforce response structure.
 */

/**
 * Individual transaction match within an item event
 */
const aiTransactionMatchSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // YYYY-MM-DD format
  description: z.string().min(1),
  amount: z.number(), // In dollars (can be negative)
  hash: z.string().min(1), // Transaction hash for deduplication
});

/**
 * Matched item event with one or more transaction matches
 */
const aiItemEventMatchSchema = z.object({
  itemId: z.string().min(1), // UUID from scheduled event
  eventPos: z.number().int().min(0),
  itemName: z.string().min(1),
  isTracking: z.boolean(),
  // Period is optional - only for tracking items
  period: z.string().optional(),
  // Array of transaction matches (1 for fixed items, multiple for tracking)
  matches: z.array(aiTransactionMatchSchema).min(1),
});

/**
 * Account matches - array of matched item events for a specific account
 */
const aiAccountMatchesSchema = z.array(aiItemEventMatchSchema);

/**
 * Complete AI transaction matching response
 */
export const aiTransactionMatchingResponseSchema = z.object({
  // Object with account names as keys, arrays of matches as values
  matches: z.record(z.string(), aiAccountMatchesSchema),
  // Optional error field for currency mismatches or other issues
  error: z.string().optional(),
});

/**
 * Type exports
 */
export type AITransactionMatch = z.infer<typeof aiTransactionMatchSchema>;
export type AIItemEventMatch = z.infer<typeof aiItemEventMatchSchema>;
export type AIAccountMatches = z.infer<typeof aiAccountMatchesSchema>;
export type AITransactionMatchingResponse = z.infer<
  typeof aiTransactionMatchingResponseSchema
>;
