import { z } from 'zod';

/**
 * Transaction Matching Schemas for Bulk Resolution
 * Used by AI Transaction Matching feature to resolve multiple matches atomically
 */

// Individual transaction data (embedded, not just index reference)
export const BulkTransactionDataSchema = z.object({
  amount: z.number().int(), // In minor units (cents)
  date: z.string(), // ISO date string
  description: z.string(),
  hash: z.string(), // SHA256 hash for deduplication
});

// Individual match to resolve
export const BulkResolutionMatchSchema = z.object({
  itemId: z.uuid(),
  scheduleId: z.uuid(), // Required: identifies which schedule's res/del array to update
  eventPos: z.number().int().min(0),
  eventDueDate: z.string(), // ISO date string of the scheduled due date
  transaction: BulkTransactionDataSchema, // Full transaction data
  matchReason: z.enum([
    'exact_name',
    'bank_name',
    'amount_date',
    'fuzzy',
    'bank_name_amount',
    'category_date',
    'name_amount',
    'category_amount',
    'name_date',
    'exact_match',
  ]),
  confidence: z.number().min(0).max(100),
  /** Review row. keep = the transaction already on the event stands.
   * add = record the bank charge as its own transaction. Omitted = add. */
  recorded: z.enum(['keep', 'add']).optional(),
  existingReceiptId: z.uuid().optional(),
});

// Request body for bulk endpoint
export const BulkResolveTransactionsSchema = z.object({
  budgetId: z.uuid(),
  matches: z.array(BulkResolutionMatchSchema).min(1).max(100), // Limit to 100 per request
});

// Response type
export const BulkResolveResponseSchema = z.object({
  resolvedCount: z.number().int().min(0),
  transactionsAddedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
  failures: z.array(
    z.object({
      itemId: z.string(),
      eventPos: z.number(),
      error: z.string(),
    }),
  ),
});

// Export types
export type BulkTransactionData = z.infer<typeof BulkTransactionDataSchema>;
export type BulkResolutionMatch = z.infer<typeof BulkResolutionMatchSchema>;
export type BulkResolveTransactionsRequest = z.infer<
  typeof BulkResolveTransactionsSchema
>;
export type BulkResolveResponse = z.infer<typeof BulkResolveResponseSchema>;
