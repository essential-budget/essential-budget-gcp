import { z } from 'zod';

/**
 * Schema for validating transaction match resolution requests
 * Used by both frontend and backend to ensure data integrity
 */
export const ItemResolutionSchema = z.object({
  itemId: z.string().describe('The ID of the budget item to resolve'),
  eventPos: z
    .number()
    .int()
    .min(0)
    .describe('The position in the item schedule (0-indexed)'),
  transactionIndex: z
    .number()
    .int()
    .min(0)
    .describe('Index of matched transaction in bank transactions array'),
  confidence: z
    .number()
    .min(0)
    .max(100)
    .describe('Confidence score 0-100'),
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
  ]).describe('Reason for the match'),
  discrepancies: z
    .array(
      z.object({
        type: z.enum(['amount', 'date', 'frequency']),
        expected: z.union([z.string(), z.number()]),
        actual: z.union([z.string(), z.number()]),
        variance: z.string().describe('e.g., "+15%" or "-3 days"'),
        severity: z.enum(['low', 'medium', 'high']),
        suggestion: z.string(),
      }),
    )
    .optional()
    .describe('Discrepancies that require user attention'),
});

export type ItemResolution = z.infer<typeof ItemResolutionSchema>;

/**
 * Schema for bulk transaction match resolution request
 */
export const BulkMatchResolutionSchema = z.object({
  budgetId: z.string().uuid().describe('Budget ID'),
  matchesToConfirm: z
    .array(ItemResolutionSchema)
    .min(1)
    .describe('Array of transaction matches to resolve'),
});

export type BulkMatchResolution = z.infer<typeof BulkMatchResolutionSchema>;
