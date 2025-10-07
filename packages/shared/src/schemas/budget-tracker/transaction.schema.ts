import { z } from 'zod';

/**
 * Transaction Schema - Matches Transaction interface from budget-tracker.ts
 *
 * **Purpose**: Represents transactions imported from CSV/TSV bank statements
 * for matching against budget items.
 *
 * **Key Fields**:
 * - `hash`: SHA256 hash of raw transaction line for deduplication
 * - `date`: ISO date string from bank statement
 * - `type`: debit/credit indicator
 * - `balance`: Running balance from bank statement
 * - `raw`: Original CSV/TSV line for debugging
 *
 * **Note**: This is different from the Transaction type in change.schema.ts,
 * which represents user-created transactions linked to item event changes.
 */

export const TransactionSchema = z.object({
  hash: z.string(),
  date: z.string(),
  description: z.string(),
  amount: z.number(),
  type: z.enum(['debit', 'credit']).optional(),
  balance: z.number().optional(),
  raw: z.string().optional(), // Original CSV/TSV line for debugging
});

// Type exports
export type Transaction = z.infer<typeof TransactionSchema>;
